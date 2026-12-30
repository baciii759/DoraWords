(function () {
  "use strict";

  const icons = {
    "hidden": `
      <circle cx="16" cy="16" r="11.5" stroke-dasharray="2.2 3.2" stroke-opacity=".55"/>
      <path d="M12.3 12.2c.2-2.2 1.6-3.7 4-3.7 2.5 0 4.1 1.5 4.1 3.7 0 1.7-.8 2.7-2.4 3.7-1.1.7-1.6 1.4-1.6 2.6"/>
      <circle cx="16.4" cy="22.9" r="1.25" fill="currentColor" stroke="none"/>
      <path d="m25.2 5.2.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7ZM6.4 23.8l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5Z" fill="currentColor" stroke="none"/>`,
    "name-tag": `
      <path d="M7 8.5h13.5l5 5.2-5 5.2H7a2 2 0 0 1-2-2v-6.4a2 2 0 0 1 2-2Z"/>
      <circle cx="8.8" cy="13.8" r="1.4"/>
      <path d="M13.5 11.2h6.2M13.5 16.2h4.2M9.5 20.8l1.5 4 3-2 3 2 1.5-4" fill="none"/>`,
    "sprout": `
      <path d="M5.5 25.5c4.5-2.2 16.5-2.2 21 0M16 25V13.5"/>
      <path d="M16 17.2c-5.1.3-7.3-2.2-7.8-5.7 4.4-.5 7.3 1.4 7.8 5.7ZM16 13.7c.5-4.3 3.2-6.7 7.7-7-.1 4.5-2.6 7.1-7.7 7Z" fill="currentColor" fill-opacity=".16"/>
      <path d="M23.5 20.2v3M22 21.7h3" stroke-width="1.5"/>`,
    "club-ten": `
      <rect x="5.5" y="6" width="21" height="20" rx="4.5"/>
      <circle cx="10.5" cy="12" r="1.25"/><circle cx="15.5" cy="12" r="1.25"/><circle cx="20.5" cy="12" r="1.25"/>
      <circle cx="10.5" cy="17" r="1.25"/><circle cx="15.5" cy="17" r="1.25"/><circle cx="20.5" cy="17" r="1.25"/>
      <path d="M8 22.3h16" stroke-width="1.3"/>`,
    "anvil": `
      <path d="M4.5 10.8h12.3c2.7 0 4.2 1.3 5.5 2.9l5.2 2.2c-2.5 1.5-5.4 2.3-8.5 2.3h-5.7l-2.2 4.5h12.1v3H8.3v-3l2.4-5.1H8.1l-3.6 2Z" fill="currentColor" fill-opacity=".14"/>
      <path d="m22.6 5.5 3.8 2.3-2.4 3.7M23.2 4.3l1.2 6.4" stroke-width="1.5"/>
      <path d="m25.5 2.8.6 1.9 1.9.6-1.9.6-.6 1.9-.6-1.9-1.9-.6 1.9-.6Z" fill="currentColor" stroke="none"/>`,
    "hundred-pearl": `
      <path d="M4.8 17.5c2.2 6.1 6.1 9 11.2 9s9-2.9 11.2-9c-2.7 1.9-5.1 3.1-7.4 3.8H12.2c-2.3-.7-4.7-1.9-7.4-3.8Z" fill="currentColor" fill-opacity=".14"/>
      <path d="M16 17.2c-4.8 0-8.2-2.8-8.2-6.5M16 17.2c4.8 0 8.2-2.8 8.2-6.5"/>
      <path d="M16 6.2c2.4 0 4.3 1.9 4.3 4.3 0 3.1-1.9 5.6-4.3 7.2-2.4-1.6-4.3-4.1-4.3-7.2 0-2.4 1.9-4.3 4.3-4.3Z" fill="currentColor" fill-opacity=".2"/>
      <path d="M7 19.1c2.7 2.8 5.7 4.3 9 4.3s6.3-1.5 9-4.3" stroke-width="1.3"/>`,
    "month-moon": `
      <rect x="8" y="5.5" width="19" height="20" rx="3.5" fill="currentColor" fill-opacity=".09"/>
      <path d="M8 11h19M13 4v4M22 4v4"/>
      <path d="M4.8 10.3v12.4a3.3 3.3 0 0 0 3.3 3.3h10.2" />
      <path d="M20.2 14.2a5.3 5.3 0 1 1-6.2 8.1 5.9 5.9 0 0 0 6.2-8.1Z" fill="currentColor" fill-opacity=".22"/>
      <circle cx="14.1" cy="24.5" r=".8" fill="currentColor" stroke="none"/><circle cx="19.6" cy="25" r=".8" fill="currentColor" stroke="none"/>`,
    "word-ocean": `
      <path d="M4.8 9.5c3.5-2 7.2-2 11.2.8v14.4c-4-2.8-7.7-2.8-11.2-.8ZM27.2 9.5c-3.5-2-7.2-2-11.2.8v14.4c4-2.8 7.7-2.8 11.2-.8Z" fill="currentColor" fill-opacity=".12"/>
      <path d="M7.5 14c2.1-.5 3.7-.2 5.2.7M7.5 18c2.1-.5 3.7-.2 5.2.7M19.3 14.7c1.5-.9 3.1-1.2 5.2-.7M19.3 18.7c1.5-.9 3.1-1.2 5.2-.7"/>
      <path d="M3 6.2c2.7-.7 4.3.2 5.3 1.8M29 23.8c-2.7.7-4.3-.2-5.3-1.8" stroke-width="1.4"/>`,
    "bullseye-arrow": `
      <circle cx="14.2" cy="17.8" r="9.2" fill="currentColor" fill-opacity=".07"/>
      <circle cx="14.2" cy="17.8" r="5.2"/><circle cx="14.2" cy="17.8" r="1.3" fill="currentColor"/>
      <path d="M14.2 17.8 26.8 5.2M21.5 5h5.7v5.7" />
      <path d="m25.6 7.2-5.1 1.1 3.2 3.2Z" fill="currentColor" fill-opacity=".26"/>
      <path d="M5.3 21.4v4.3h4.3" stroke-width="1.4"/>`,
    "almost-ring": `
      <path d="M25.7 21.8A11 11 0 1 1 23.1 8.3" />
      <path d="M23.1 8.3A11 11 0 0 1 27 14.2" stroke-width="3"/>
      <circle cx="16" cy="16" r="2.1" fill="currentColor" fill-opacity=".2"/>
      <path d="m16 16 8.8-8.9M21.4 7.1h3.4v3.4" />
      <path d="m26.9 3.6.5 1.6 1.6.5-1.6.5-.5 1.6-.5-1.6-1.6-.5 1.6-.5Z" fill="currentColor" stroke="none"/>`,
    "mountain-flag": `
      <path d="m4 24.5 7.3-11 4 5.8 3.2-4.4 9.5 9.6Z" fill="currentColor" fill-opacity=".12"/>
      <path d="M4 24.5h24M8.5 24.5c3.2-1.8 5.6-4.5 7.2-8.2M17.2 24.5c1.6-2.3 3.3-4 5.1-5.2"/>
      <path d="M22.2 5v9.2"/><path d="M22.2 5.4h5.5l-2 2.5 2 2.5h-5.5Z" fill="currentColor" fill-opacity=".22"/>
      <circle cx="11.4" cy="13.4" r="1.1" fill="currentColor" stroke="none"/>`,
    "three-steps": `
      <path d="M5.1 22.4c2.8.4 4.9-1.1 5.8-4.5 1.8 2.4 1.2 5.4-1.6 7-2.7.3-4.3-1-4.2-2.5Z" fill="currentColor" fill-opacity=".14"/>
      <path d="M13.5 16.2c2.5.2 4.2-1.1 4.9-4 2.2 2.1 1.8 4.8-.6 6.3-2.3.5-3.9-.7-4.3-2.3Z" fill="currentColor" fill-opacity=".2"/>
      <path d="M21.2 10.2c2.3.1 3.7-1.1 4.2-3.6 2.3 1.7 2.2 4.2.2 5.7-2.1.7-3.7-.3-4.4-2.1Z" fill="currentColor" fill-opacity=".27"/>
      <path d="M5.5 26.3c5.6 1.7 13.3.3 21.4-4.4" stroke-dasharray="2.2 2.6"/>`,
    "fine-line": `
      <circle cx="11" cy="16" r="7.5" fill="currentColor" fill-opacity=".1"/>
      <circle cx="21" cy="16" r="7.5"/>
      <path d="M16 5.3v21.4" stroke-width="1.15"/>
      <path d="M16 8.2c-1.6-2-1.6-3.7 0-5.2 1.6 1.5 1.6 3.2 0 5.2ZM16 29c-1.4-1.7-1.4-3.2 0-4.5 1.4 1.3 1.4 2.8 0 4.5Z" fill="currentColor" stroke="none"/>
      <path d="M5.2 16h3M23.8 16h3" stroke-width="1.3"/>`,
    "triple-bloom": `
      <path d="M8 28c4.3-4.8 9.3-8.5 15.8-11.1M14.2 22.3c-1.3-3.7-.3-6.3 2.7-8.1M18.8 18.4c.9-3.8 3-6 6.5-6.8" />
      <path d="M10.6 15.3c-2.9-2-3.2-4.1-1.8-5.7 2 .2 3.1 1.3 3.6 3.1 1.1-1.8 2.4-2.6 4.1-2.5 1 1.8.3 3.5-1.8 5.2-1.5.6-2.9.6-4.1-.1Z" fill="currentColor" fill-opacity=".22"/>
      <circle cx="12.4" cy="12.6" r="1.3" fill="currentColor"/>
      <path d="M22 11c-1.9-1.8-1.7-3.6-.4-5 1.9-.2 3 .7 3.6 2.5 1.3-1.2 2.6-1.5 4.1-.9.5 1.8-.5 3.2-2.7 4.3-1.7.1-3.2-.2-4.6-.9Z" fill="currentColor" fill-opacity=".28"/>
      <circle cx="24.1" cy="9.6" r="1.1" fill="currentColor"/>`,
    "rising-chart": `
      <path d="M5 25.5h22M6.8 21v4.5M12.2 17.2V25.5M17.6 13.4v12.1M23 9.2v16.3" stroke-opacity=".34"/>
      <path d="m5.2 22.3 5.6-3.1 5.1-4.7 7.2-7.5" stroke-width="2.3"/>
      <path d="M18.4 6.7h5.2v5.2" stroke-width="2.1"/>
      <circle cx="5.2" cy="22.3" r="2.1" fill="currentColor"/><circle cx="22.9" cy="7.5" r="1.4" fill="currentColor" stroke="none"/>
      <path d="m8.1 15.5.4-2.1 2.1.3" />`,
    "single-bolt": `
      <circle cx="17" cy="18" r="9.5" fill="currentColor" fill-opacity=".07"/>
      <circle cx="17" cy="18" r="5.5"/><circle cx="17" cy="18" r="1.4" fill="currentColor"/>
      <path d="m9.2 3 2.7 11.9 3.5-1.7 1.8 5.9 3.8-1.2-1.8-5.8 3.9-.6Z" fill="currentColor" fill-opacity=".28"/>
      <path d="m7.2 25.8-2 2M27 8.2l-1.5 1.1M28 20.8l-2.6-.2" stroke-width="1.4"/>`,
    "sun-gate": `
      <path d="M6.5 26V14.8a9.5 9.5 0 0 1 19 0V26M3.8 26h24.4"/>
      <path d="M12.8 26v-8.2a3.2 3.2 0 0 1 6.4 0V26" fill="currentColor" fill-opacity=".13"/>
      <path d="M16 7.2V3.8M9.4 9.3 7 6.9M22.6 9.3 25 6.9M16 10.9v2.2" stroke-width="1.5"/>
      <path d="m16 11.3 1.3 2.6 2.9.4-2.1 2 .5 2.8-2.6-1.3-2.6 1.3.5-2.8-2.1-2 2.9-.4Z" fill="currentColor" stroke="none"/>`,
    "victory-flag": `
      <path d="M8 27V5.3"/><path d="M8 6.2c4.8-2.4 9.2 1.9 14 0v9.7c-4.8 1.9-9.2-2.4-14 0Z" fill="currentColor" fill-opacity=".2"/>
      <path d="m15 9.5 1 2 2.2.3-1.6 1.5.4 2.2-2-1-2 1 .4-2.2-1.6-1.5 2.2-.3Z" fill="currentColor" stroke="none"/>
      <path d="M4.8 27h15.4M11 27l2.4-4.6 2.3 4.6"/>`,
    "top-ten": `
      <path d="M8 27V10.6M13.3 27V6.8M18.7 27V13.2M24 27V9.4M5 27h22"/>
      <path d="m13.3 3 2.7 1.5-.4-3.1M13.3 3l-2.2 1.2" stroke-width="1.2"/>
      <path d="M10 20.8h16.5" stroke-width="1.2"/><path d="m23.3 18.9 1 1.8 1.9.3-1.4 1.4.3 1.9-1.8-.9-1.8.9.3-1.9-1.4-1.4 1.9-.3Z" fill="currentColor" stroke="none"/>`,
    "three-days": `
      <rect x="4.5" y="7" width="16" height="18" rx="3" fill="currentColor" fill-opacity=".1"/>
      <rect x="10.5" y="4" width="17" height="21" rx="3.2"/>
      <path d="M10.5 10.2h17M15.2 3v3.2M22.8 3v3.2"/>
      <path d="m14 17.3 2.3 2.3 4.4-4.8" stroke-width="2.1"/>
      <circle cx="7.7" cy="14" r=".8" fill="currentColor" stroke="none"/><circle cx="7.7" cy="19.5" r=".8" fill="currentColor" stroke="none"/>`,
    "podium": `
      <path d="M4.5 27V19h6.7v8M12.7 27V9h6.6v18M20.8 27v-5.2h6.7V27M3 27h26" fill="currentColor" fill-opacity=".1"/>
      <path d="m16 4.4.9 2 2.2.3-1.6 1.5.4 2.2-1.9-1-1.9 1 .4-2.2-1.6-1.5 2.2-.3Z" fill="currentColor" fill-opacity=".3"/>
      <path d="M16 12.4v5M14.2 14h3.6" stroke-width="1.3"/><circle cx="7.8" cy="22.2" r="1.1" fill="currentColor" stroke="none"/><circle cx="24.1" cy="24.5" r="1.1" fill="currentColor" stroke="none"/>`,
    "seven-days": `
      <rect x="5" y="6" width="22" height="21" rx="4" fill="currentColor" fill-opacity=".09"/>
      <path d="M5 12h22M11 4v4.7M21 4v4.7"/>
      <circle cx="10.2" cy="16.8" r="1.15" fill="currentColor" stroke="none"/><circle cx="16" cy="16.8" r="1.15" fill="currentColor" stroke="none"/><circle cx="21.8" cy="16.8" r="1.15" fill="currentColor" stroke="none"/>
      <circle cx="10.2" cy="22" r="1.15" fill="currentColor" stroke="none"/><circle cx="16" cy="22" r="1.15" fill="currentColor" stroke="none"/>
      <path d="m20.7 21.4 1.2 1.3 2.1-2.4" stroke-width="1.8"/>`,
    "winged-clock": `
      <circle cx="16" cy="17.3" r="8.2" fill="currentColor" fill-opacity=".09"/>
      <path d="M16 13.2v4.5l3.1 1.8M13.3 5.4h5.4M16 5.4v3.8M22.1 8.5l1.8 1.8"/>
      <path d="M7.5 14.2 2.8 11v2.8l2.3 1.3-2.3 1.1v2.6l4.7-2.4M24.5 14.2 29.2 11v2.8L26.9 15l2.3 1.1v2.6l-4.7-2.4" fill="currentColor" fill-opacity=".2" stroke-width="1.4"/>`,
    "night-owl": `
      <path d="M25.8 5.2a11 11 0 1 0 1 15.4A10 10 0 0 1 25.8 5.2Z" fill="currentColor" fill-opacity=".17"/>
      <path d="M8.5 18.3c0-4.3 3.1-7.2 7.5-7.2s7.5 2.9 7.5 7.2c0 4.1-3.2 6.7-7.5 6.7s-7.5-2.6-7.5-6.7Z"/>
      <circle cx="12.7" cy="18.2" r="2.1"/><circle cx="19.3" cy="18.2" r="2.1"/>
      <circle cx="12.7" cy="18.2" r=".8" fill="currentColor" stroke="none"/><circle cx="19.3" cy="18.2" r=".8" fill="currentColor" stroke="none"/>
      <path d="m16 20.3-1.4 1.6 1.4.9 1.4-.9Z" fill="currentColor" stroke="none"/>
      <path d="m8.4 12.7-2-2.1M23.6 12.7l2-2.1" stroke-width="1.5"/>`,
    "dawn-bird": `
      <path d="M4.5 25.5h23M7.2 21.7a8.8 8.8 0 0 1 17.6 0" fill="currentColor" fill-opacity=".11"/>
      <path d="M16 9.3V5.8M8.6 12.1 6.3 9.8M23.4 12.1l2.3-2.3" stroke-width="1.4"/>
      <path d="M9.1 16.9c1.7-2.4 3.5-2.7 5.3-1 1.2-2.1 2.7-2.7 4.5-1.8-1.4.9-2.1 2-2.1 3.4-2.7-1.5-5.2-1.7-7.7-.6Z" fill="currentColor"/>
      <path d="M18.8 10.7c1.3-1.5 2.6-1.6 3.9-.4 1-.9 2.1-1 3.2-.3-2.1.5-3.3 1.4-3.7 2.8-1.1-.9-2.2-1.6-3.4-2.1Z" fill="currentColor" fill-opacity=".55" stroke-width="1.2"/>`,
    "weekend-camp": `
      <path d="M4 26h24M5.5 26 15 9.1 24.5 26M15 9.1v16.9M9.8 18.2h10.4M15 14.1l-3 4.1M15 14.1l3 4.1" fill="currentColor" fill-opacity=".11"/>
      <circle cx="24.2" cy="7.8" r="3.2" fill="currentColor" fill-opacity=".25"/>
      <path d="M24.2 2.8v1.4M29.2 7.8h-1.4M27.7 4.3l-1 1M20.7 4.3l1 1" stroke-width="1.3"/>
      <path d="m5.1 18.7 2.4-5.2 2.5 5.2Z" fill="currentColor" fill-opacity=".17" stroke-width="1.4"/>`,
    "twelve-tiles": `
      <rect x="4.2" y="6.2" width="4.8" height="4.8" rx="1.2"/><rect x="10.4" y="6.2" width="4.8" height="4.8" rx="1.2"/><rect x="16.6" y="6.2" width="4.8" height="4.8" rx="1.2"/>
      <rect x="22.8" y="6.2" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".22"/><rect x="4.2" y="13.6" width="4.8" height="4.8" rx="1.2"/><rect x="10.4" y="13.6" width="4.8" height="4.8" rx="1.2"/>
      <rect x="16.6" y="13.6" width="4.8" height="4.8" rx="1.2"/><rect x="22.8" y="13.6" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".22"/><rect x="4.2" y="21" width="4.8" height="4.8" rx="1.2"/>
      <rect x="10.4" y="21" width="4.8" height="4.8" rx="1.2"/><rect x="16.6" y="21" width="4.8" height="4.8" rx="1.2"/><rect x="22.8" y="21" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".22"/>`,
    "crossed-paths": `
      <circle cx="9.2" cy="22.8" r="4" fill="currentColor" fill-opacity=".13"/><circle cx="22.8" cy="22.8" r="4"/>
      <path d="M9.2 18.8C9.2 10 14 6.2 22.8 6.2M22.8 18.8C22.8 10 18 6.2 9.2 6.2" />
      <path d="M22.8 6.2 19.4 3.3M22.8 6.2l-4.2.6M9.2 6.2l3.4-2.9M9.2 6.2l4.2.6" stroke-width="1.4"/>
      <circle cx="9.2" cy="22.8" r="1.2" fill="currentColor" stroke="none"/><circle cx="22.8" cy="22.8" r="1.2" fill="currentColor" stroke="none"/>`
  };

  window.AchievementIcons = Object.freeze({
    has(name) {
      return Object.prototype.hasOwnProperty.call(icons, name);
    },
    render(name) {
      const body = icons[name] || icons["name-tag"];
      return '<svg class="achievement-icon" viewBox="0 0 32 32" aria-hidden="true" ' +
        'fill="none" stroke="currentColor" stroke-width="1.65" ' +
        'stroke-linecap="round" stroke-linejoin="round">' + body + "</svg>";
    }
  });
})();
