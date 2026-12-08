import { StarMark } from './star-mark';

/**
 * First-open welcome screen: the star, "Welcome to BetProStar" and the welcome lines appearing one
 * after another, shown for 10 seconds so people read them (once per visit; the next pages open
 * straight away). Rendered in the page HTML so it shows instantly, before any JavaScript loads. A
 * tiny inline script fades it out after 10 s and remembers that for the rest of the visit; if
 * scripts never run, CSS hides it at the same time. Automated test browsers get 2.5 s.
 */
const SCRIPT = `(function(){var d=document.documentElement;try{if(sessionStorage.getItem('bps-splash')){d.classList.add('splash-done');return}}catch(e){}
var t0=Date.now();function hide(){setTimeout(function(){d.classList.add('splash-hide');try{sessionStorage.setItem('bps-splash','1')}catch(e){}
setTimeout(function(){d.classList.add('splash-done')},450)},Math.max(0,(navigator.webdriver?2500:10000)-(Date.now()-t0)))}
if(document.readyState==='complete')hide();else window.addEventListener('load',hide)})();`;

export function Splash() {
  return (
    <>
      <div className="splash" role="status" aria-label="Loading BetProStar">
        <StarMark className="splash-tag size-20" />
        <div className="mt-5 px-6 text-center">
          <p className="text-[15px] font-semibold text-muted">Welcome to</p>
          <p className="mt-0.5 text-4xl font-black leading-none tracking-tight">
            <span className="text-brand-600">Bet</span>
            <span className="text-go-600">ProStar</span>
          </p>
          <p className="splash-line mt-3 text-lg font-black uppercase tracking-wide text-ink" style={{ animationDelay: '1.2s' }}>Your African giant</p>
          <p className="splash-line mt-1 text-base font-bold italic text-go-600" style={{ animationDelay: '3s' }}>See the difference</p>
          <p className="splash-line mt-2 text-sm text-muted" style={{ animationDelay: '4.8s' }}>Your world of sports and casino betting</p>
        </div>
        <div className="splash-bar mt-8 h-1 w-40 overflow-hidden rounded-full bg-brand-100" aria-hidden>
          <span className="block h-full w-1/3 rounded-full bg-brand-600" />
        </div>
      </div>
      <script dangerouslySetInnerHTML={{ __html: SCRIPT }} />
    </>
  );
}
