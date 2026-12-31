"""Prepare word-form co-occurrence features; never consumes supervision or user input."""
from pathlib import Path
from collections import defaultdict
from hashlib import sha256
import re, sys, struct, json, subprocess
root=Path(__file__).resolve().parents[3]
resource='https://huggingface.co/conanyu/tencent-ailab-embedding-zh-d200-v0.2.0-optim/resolve/26b432a69cca98e291a76b6e8e8890f3527b67b5/tencent-ailab-embedding-zh-d200-v0.2.0-key.txt'
keysum='9f4de2a6fcdd79692f172b6cf65078ced619919fd60e80c031f61bf13ac5e58a'
def collect(keyfile,targets):
    if sha256(keyfile.read_bytes()).hexdigest()!=keysum:
        raise ValueError("Unexpected word index")
    freq={}
    counts={t:{} for t in targets}
    lengths=sorted(set(map(len,targets)))
    match=re.compile('|'.join(re.escape(w) for w in sorted(targets,key=lambda s:(-len(s),s))))
    accepts=re.compile(r'[\u3400-\u9fffA-Za-z0-9]{2,14}')
    with keyfile.open('rb') as f:
        for i,line in enumerate(f):
            token=line.rstrip(b'\r\n').decode('gb18030','replace')
            if not accepts.fullmatch(token):continue
            if i<1_000_000:freq[token]=i
            if (i>2_500_000 and len(token)>11) or not match.search(token): continue
            for j in range(len(token)):
                for n in lengths:
                    if j+n>len(token):break
                    word=token[j:j+n]
                    if word not in counts or word==token:continue
                    if n==1 and i>4_000_000:continue
                    # At most two intervening characters on either side.
                    for left,side in enumerate([token[j+n:],token[:j][::-1]]):
                        for offset in range(min(3,len(side))):
                            for k in range(1,min(5,len(side)-offset)+1):
                                if k==1 and (offset>0 or len(side)>2):continue
                                w=side[offset:offset+k]
                                if left:w=w[::-1]
                                if w==word:continue
                                hit=counts[word].setdefault(w,[0,0])
                                hit[0]+=1
                                if len(token)==k+n:hit[1]=1
    return counts,freq

def pack(targets,counts,freq,out,small=False):
    byterm=defaultdict(list)
    sizes=[]
    for j,w in enumerate(targets):
        size=0
        for u,(n,b) in counts[w].items():
            if u not in freq and n<2:continue
            byterm[u].append((j,n,b));size+=1
        sizes.append(size)
    words=sorted(byterm if small else set(byterm)|set(freq))
    pieces=bytearray()
    strings=bytearray()
    offsets=bytearray()
    for w in words:
        offsets+=struct.pack('<III',len(strings),len(pieces),freq.get(w,1000000))
        strings+=w.encode('utf8')
        for j,n,b in byterm.get(w,()):
            pieces+=struct.pack('<HH',j,min(32767,n)+32768*b)
    offsets+=struct.pack('<III',len(strings),len(pieces),0)
    dest=out.with_suffix(".tmp")
    with dest.open("wb") as f:
        f.write(struct.pack('<4sIII', b'DWP1',len(words),len(targets),len(strings)))
        f.write(struct.pack('<'+'I'*len(sizes),*sizes))
        f.write(offsets);f.write(strings);f.write(pieces)
    expected=json.loads((root/'server'/'ranking'/'association-v4.json').read_text())['phraseHash']
    if sha256(dest.read_bytes()).hexdigest()!=expected:
        dest.unlink()
        raise ValueError('Phrase index does not match the trained model')
    print('phrase features',len(words),'terms',len(pieces)//4,'entries',dest.stat().st_size,'bytes',sha256(dest.read_bytes()).hexdigest())
    dest.replace(out)
if __name__=="__main__":
    path=Path(sys.argv[1]) if len(sys.argv)>1 else root/'models'/'training'/'tc.keys'
    if not path.exists():
        path.parent.mkdir(parents=True,exist_ok=True)
        tmp=path.with_suffix('.part')
        subprocess.run(['curl','--proto','=https','--proto-redir','=https','-fLsS','--retry','2','--max-time','300',resource,'-o',str(tmp)],check=True)
        if sha256(tmp.read_bytes()).hexdigest()!=keysum:raise ValueError('Unexpected word index')
        tmp.replace(path)
    vocabulary=json.loads(subprocess.check_output(['node','-e','process.stdout.write(JSON.stringify(require("./data.js").lexicon.map(e=>e.w)))'],cwd=root))
    counts,freq=collect(path,vocabulary)
    pack(vocabulary,counts,freq,root/'models'/'phrases.bin')
