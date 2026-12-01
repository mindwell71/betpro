/**
 * First-open loading screen: "Bet" with the PROSTAR tag floating in the air.
 * Rendered in the page HTML so it shows instantly, before any JavaScript loads. A tiny inline
 * script fades it out once the page has loaded (at least ~1 s, so it doesn't just flash) and
 * remembers that for the rest of the visit. If scripts never run, CSS hides it after 6 s.
 */
const SCRIPT = `(function(){var d=document.documentElement;try{if(sessionStorage.getItem('bps-splash')){d.classList.add('splash-done');return}}catch(e){}
var t0=Date.now();function hide(){setTimeout(function(){d.classList.add('splash-hide');try{sessionStorage.setItem('bps-splash','1')}catch(e){}
setTimeout(function(){d.classList.add('splash-done')},450)},Math.max(0,1000-(Date.now()-t0)))}
if(document.readyState==='complete')hide();else window.addEventListener('load',hide)})();`;

export function Splash() {
  return (
    <>
      <div className="splash" role="status" aria-label="Loading BetProStar">
        <div className="flex items-start" aria-hidden>
          <span className="text-6xl font-black leading-none tracking-tight text-navy-900">
            <span className="text-brand-600">B</span>et
          </span>
          <span className="splash-tag ml-1 rounded-lg bg-green-500 px-2.5 py-1 text-base font-black leading-none tracking-wider text-white shadow-lg shadow-green-600/40">
            PROSTAR
          </span>
        </div>
        <div className="splash-bar mt-10 h-1 w-40 overflow-hidden rounded-full bg-brand-100" aria-hidden>
          <span className="block h-full w-1/3 rounded-full bg-brand-600" />
        </div>
      </div>
      <script dangerouslySetInnerHTML={{ __html: SCRIPT }} />
    </>
  );
}
