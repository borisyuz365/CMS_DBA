// DBA Runtime — renders match cards into GAM creatives.
//
// Embedded by the GAM creative (external script URL or inlined into the
// exported HTML snippet). On load it finds every `.matches[data-feed]` node,
// fetches its feed JSON (or paints data-sample-b64), and renders an
// auto-rotating carousel of match cards inside.
//
// Hosted by Express at GET /dba-runtime.js. CDN cache is 5 minutes so a
// redeploy propagates without re-publishing GAM creatives.
//
// Public API:
//   window.DbaRenderMatches(node, data)   manual render hook
//
// Node attributes (read at run time):
//   data-feed         required — AdsGeneratorService /GetPayload URL
//   data-per-slide    games per slide (default 2). Replaces older data-max.
//   data-interval     ms between slides (default 3500)
//   data-transition   ms slide animation (default 700)
//   data-max          legacy alias for data-per-slide (kept so older creatives
//                     keep working without re-publish)
//
// Feed shape — accepts any of:
//   { Games:   [ { Comps:[{ID,Name,SName}], Lines:[{Options:[{Num,Rate}]}],
//                  ISOStartTime, FormatedStartTime } ] }   ← /GetPayload
//   { matches: [ { home:{id,name}, away:{id,name}, odds:[n,n,n],
//                  date|ISOStartTime } ] }                 ← React preview
//   [ ... ]                                                ← bare array
(function () {
  'use strict';

  var ROOT_SEL = '.matches[data-feed]';

  // Cloudinary team-logo source. 64×64 = ~3× retina for the ~21 px MPU crest.
  // c_pad + transparent canvas forces club crests AND country flags into the
  // same square frame so object-fit:contain reads as equal size in the ad.
  // d_countries:default.png yields a transparent placeholder when missing.
  var TEAM_LOGO_BASE = 'https://res.cloudinary.com/scores365/image/upload/w_64,h_64,c_pad,b_transparent,d_countries:default.png/Competitors/';

  function el(tag, props, children) {
    var n = document.createElement(tag);
    if (props) {
      for (var k in props) {
        if (!Object.prototype.hasOwnProperty.call(props, k)) continue;
        if (k === 'style') {
          for (var s in props.style) n.style[s] = props.style[s];
        } else if (k === 'text') {
          n.textContent = props[k];
        } else if (k === 'class') {
          n.className = props[k];
        } else {
          n.setAttribute(k, props[k]);
        }
      }
    }
    if (children) {
      for (var i = 0; i < children.length; i++) {
        if (children[i]) n.appendChild(children[i]);
      }
    }
    return n;
  }

  // Decimal-odds formatter. Whole numbers get a trailing .0 (3 → "3.0");
  // values that already have decimals pass through unchanged, never rounded
  // (1.85 → "1.85", 1.5 → "1.5", 2.875 → "2.875").
  function fmtOdd(rate) {
    var n = Number(rate);
    if (!isFinite(n)) return String(rate == null ? '' : rate);
    var s = String(n);
    return s.indexOf('.') === -1 ? s + '.0' : s;
  }

  // Kickoff formatter — parses the feed's UTC ISOStartTime and renders in the
  // viewer's device-local timezone. Locale is fixed pt-BR so the date order
  // (dd/MM) matches the existing pill style; only the zone follows the device.
  // Returns '' on parse failure so callers can fall back to FormatedStartTime.
  function fmtKickoff(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try {
      var date = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
      var time = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      return date + ' ' + time;
    } catch (e) {
      return '';
    }
  }

  function teamLogoUrl(id) { return id != null ? (TEAM_LOGO_BASE + id) : null; }

  // One side of the matchup.
  // MPU: names on the OUTER edges, crests inward toward the dash —
  //   home: [name][logo] · – · away: [logo][name].
  // Crests sit inward toward the dash for MPU and banner —
  //   home: [name][logo] · – · away: [logo][name].
  // Name sits in a flex slot so long names ellipsize without stretching the ad.
  function teamBlock(comp, side, layout) {
    var name = (comp && (comp.SName || comp.Name || comp.name)) || '';
    var id = comp && (comp.ID != null ? comp.ID : comp.id);
    var url = teamLogoUrl(id);
    var nameEl = el('span', { 'class': 'dba-team-name', text: name });
    var nameSlot = el('span', { 'class': 'dba-team-name-slot' }, [nameEl]);
    var children = [];
    var logoEl;
    if (url) {
      logoEl = el('img', { 'class': 'dba-team-logo', src: url, alt: '' });
    }
    // Crest first on away (and never on home) → crests face the dash.
    var crestFirst = side === 'away';
    if (crestFirst) {
      if (logoEl) children.push(logoEl);
      children.push(nameSlot);
    } else {
      children.push(nameSlot);
      if (logoEl) children.push(logoEl);
    }
    var node = el('div', { 'class': 'dba-teamblock dba-teamblock-' + side }, children);
    if (logoEl) logoEl.onerror = function () { logoEl.style.visibility = 'hidden'; };
    return node;
  }

  // Interstitial only: crest image for the odds row (same class as the
  // teams-row crest so the shared --dba-int-crest sizing CSS still applies).
  function teamCrestImg(comp) {
    var id = comp && (comp.ID != null ? comp.ID : comp.id);
    var url = teamLogoUrl(id);
    if (!url) return null;
    var logoEl = el('img', { 'class': 'dba-team-logo', src: url, alt: '' });
    logoEl.onerror = function () { logoEl.style.visibility = 'hidden'; };
    return logoEl;
  }

  function extractMatches(data) {
    if (!data) return [];
    if (Array.isArray(data.Games)) return data.Games;
    if (Array.isArray(data)) return data;
    if (Array.isArray(data.matches)) return data.matches;
    if (Array.isArray(data.games)) return data.games;
    return [];
  }

  // Kickoff millis from live feed (ISO) or preview sample ("dd/MM · HH:mm").
  function gameStartMs(m) {
    if (!m) return NaN;
    var iso = m.ISOStartTime || m.isoStartTime || m.StartTime;
    if (iso) {
      var t = Date.parse(iso);
      if (!isNaN(t)) return t;
    }
    var raw = m.date || m.FormatedStartTime || m.STime || '';
    var match = String(raw).match(/(\d{1,2})\/(\d{1,2})\s*[·.\-]?\s*(\d{1,2}):(\d{2})/);
    if (!match) return NaN;
    var day = +match[1];
    var month = +match[2] - 1;
    var hour = +match[3];
    var min = +match[4];
    var now = new Date();
    var d = new Date(now.getFullYear(), month, day, hour, min, 0, 0);
    return d.getTime();
  }

  // Only future kickoffs (1 min clock skew). Live in-play (Active) stays.
  function isUpcomingOrLive(m) {
    if (m && (m.Active === true || m.active === true)) return true;
    var t = gameStartMs(m);
    if (isNaN(t)) return false;
    return t >= Date.now() - 60 * 1000;
  }

  function filterUpcoming(games) {
    if (!games || !games.length) return [];
    return games.filter(isUpcomingOrLive);
  }

  function injectStyles() {
    if (document.getElementById('dba-runtime-styles')) return;
    // Scoped under .matches so the creative's outer .ad styles own
    // positioning/typography. Visual tuning should track AdPreview.jsx's MPU
    // MatchRow and the carousel viewport sizing in mpu-standard.html.
    var css =
      /* Track/slide widths are set in mountCarousel (slideCount-aware). Do not
         put width/max-width:100% here — that resolves against the wide track and
         collapses the carousel to a single non-scrolling viewport. */
      '.matches .dba-track { display: flex; flex-wrap: nowrap; flex-shrink: 0; height: 100%; will-change: transform; }' +
      /* Carousel owns horizontal swipes. Android GAM WebViews often ignore
         touch-action on nested nodes and cancel pointer streams — shell-level
         none + touch listeners (bindSwipe) keep flings from becoming link-drags. */
      '.ad-shell, .ad-shell .ad,' +
      '.matches, .matches .dba-track, .matches .dba-slide { touch-action: none; }' +
      /* Kill native link-drag / text-select so desktop GAM preview can swipe. */
      '.ad-shell, .ad-shell .ad, .matches {' +
        ' -webkit-user-drag: none; user-select: none; -webkit-user-select: none;' +
      '}' +
      '.ad-shell .ad { -webkit-user-drag: none; }' +
      '.matches .dba-slide {' +
        'flex: 0 0 auto;' +
        'display: flex; flex-direction: column; gap: 8px;' +
        'box-sizing: border-box; overflow: hidden;' +
      '}' +
      '.ad-stack .matches .dba-slide { overflow: hidden; }' +
      '.matches[data-layout="banner"] .dba-slide { overflow: hidden; }' +
      /* Welcome offer = carousel slide 0 (baked data-welcome-* on .matches).
         NOTE: never put `+` immediately after a block comment — JS parses
         `+ '.foo'` as unary-plus → NaN and corrupts the whole stylesheet.
         Geometry mirrors AdPreview renderWelcomePage: expand ONLY while the
         welcome slide is active. Match slides keep axisY stack so cards keep
         natural height and odds are not flex-shrunk away. */
      '.matches .dba-slide-welcome {' +
        'justify-content: flex-start; align-items: stretch; gap: 0;' +
        'padding: 10px 0 0; height: 100%; text-align: center;' +
        'box-sizing: border-box;' +
      '}' +
      '.ad-shell.legal-band .matches .dba-slide-welcome { padding-top: 8px; }' +
      /* Offer slide only: fill top→CTA like AdPreview page carousel. */
      '.ad-shell.dba-on-welcome .ad-stack {' +
        'top: 0; bottom: 62px; left: 14px; right: 14px;' +
        'transform: none; height: auto;' +
      '}' +
      '.ad-shell.legal-band.dba-on-welcome .ad-stack {' +
        'left: 12px; right: 12px; bottom: 69px;' +
      '}' +
      '.ad-shell.legal-strip.dba-on-welcome .ad-stack { bottom: 68px; }' +
      '.ad-shell.dba-on-welcome .ad-stack .matches {' +
        'height: 100%; position: relative;' +
      '}' +
      /* MPU welcome: slide owns logo+pill, so drop the shell logo.
         Banner + interstitial keep the shell logo (same size/placement as
         match slides — AdPreview renderWelcomeInterstitial parity). */
      '.ad-shell.dba-on-welcome .logo-wrap {' +
        'display: none !important;' +
      '}' +
      /* Class (not :has) — older Android GAM WebViews lack :has() and would
         hide the shell logo on welcome while the pill stayed put. */
      '.ad-shell.dba-on-welcome.dba-layout-banner .logo-wrap,' +
      '.ad-shell.dba-on-welcome.dba-layout-interstitial .logo-wrap,' +
      '.ad-shell.dba-on-welcome:has(.matches[data-layout="banner"]) .logo-wrap,' +
      '.ad-shell.dba-on-welcome:has(.matches[data-layout="interstitial"]) .logo-wrap {' +
        'display: flex !important;' +
      '}' +
      '.matches .dba-welcome-top {' +
        'display: flex; align-items: center; justify-content: space-between;' +
        'flex-shrink: 0; gap: 8px; margin-bottom: 8px;' +
      '}' +
      '.ad-shell.legal-band .matches .dba-welcome-top { margin-bottom: 4px; }' +
      /* Interstitial: pill clears the lowered shell logo. Same --dba-logo-shift
         as logo transform (set in boot) so iOS + Android match. */
      '.matches[data-layout="interstitial"] .dba-welcome-top {' +
        'justify-content: center;' +
        'margin-top: calc(var(--dba-logo-shift, 14px) + 12px);' +
        'margin-bottom: 0.8em;' +
      '}' +
      '.matches .dba-welcome-logo {' +
        'width: 42px; height: 42px; flex-shrink: 0;' +
        'background-size: contain; background-repeat: no-repeat; background-position: center;' +
      '}' +
      '.ad-shell.legal-band .matches .dba-welcome-logo { width: 32px; height: 32px; }' +
      '.matches[data-layout="interstitial"] .dba-welcome-logo { display: none !important; }' +
      '.matches .dba-welcome-pill {' +
        'padding: 3px 8px 1px; border-radius: 999px;' +
        'font-size: 9px; font-weight: 800; line-height: 1;' +
        'letter-spacing: 0.06em; text-indent: 0.06em;' +
        'text-transform: uppercase; text-align: center; flex-shrink: 0;' +
      '}' +
      '.ad-shell.legal-band .matches .dba-welcome-pill { padding: 2px 6px 1px; font-size: 8px; }' +
      '.matches .dba-welcome-copy {' +
        'flex: 1 1 auto; display: flex; flex-direction: column;' +
        'justify-content: center; align-items: center; gap: 6px;' +
        'min-height: 0; padding: 0 4px; box-sizing: border-box;' +
      '}' +
      '.ad-shell.legal-band .matches .dba-welcome-copy { gap: 4px; }' +
      '.matches .dba-welcome-head {' +
        'font-size: 22px; font-weight: 800; line-height: 1.05; letter-spacing: -0.02em;' +
      '}' +
      '.ad-shell.legal-band .matches .dba-welcome-head { font-size: 18px; }' +
      '.matches .dba-welcome-sub { font-size: 11px; opacity: 0.8; line-height: 1.25; }' +
      '.ad-shell.legal-band .matches .dba-welcome-sub { font-size: 10px; }' +
      '.matches .dba-welcome-terms { font-size: 8px; opacity: 0.55; line-height: 1.2; margin-top: 2px; }' +
      '.ad-shell.legal-band .matches .dba-welcome-terms { font-size: 7px; }' +
      /* Banner welcome: copy only (shell owns logo + CTA + legal). */
      '.matches[data-layout="banner"] .dba-welcome-top { display: none; }' +
      '.matches[data-layout="banner"] .dba-welcome-copy {' +
        'flex: 0 1 auto; padding: 0; gap: 1px; justify-content: center;' +
      '}' +
      '.matches[data-layout="banner"] .dba-welcome-head { font-size: 11px; }' +
      '.matches[data-layout="banner"] .dba-welcome-sub { font-size: 7.5px; }' +
      '.matches[data-layout="banner"] .dba-welcome-terms { display: none; }' +
      '.matches[data-layout="banner"] .dba-welcome-logo { display: none; }' +
      '.matches[data-layout="banner"] .dba-welcome-pill { display: none; }' +
      /* Banner never shows carousel dots (format is too short). */
      '.ad-shell .matches[data-layout="banner"] ~ .dba-dots,' +
      '.ad-shell > .dba-dots-shell[data-layout="banner"],' +
      '.ad .dba-dots[data-layout="banner"] { display: none !important; }' +
      /* em → scales with shell fontSize (designScale on tall slots). */
      '.matches[data-layout="interstitial"] .dba-welcome-head { font-size: 6.2em; line-height: 1.05; }' +
      '.matches[data-layout="interstitial"] .dba-welcome-sub { font-size: 3.8em; line-height: 1.25; }' +
      '.matches[data-layout="interstitial"] .dba-welcome-terms { font-size: 2.4em; }' +
      '.matches[data-layout="interstitial"] .dba-welcome-pill { font-size: 2.4em; padding: 0.35em 1em; }' +
      '.ad .cta { transition: opacity 180ms ease; }' +
      /* Never flex-shrink MPU cards — that was clipping the odds row. */
      '.matches .dba-card {' +
        'background: rgba(255,255,255,0.10); border: 1px solid rgba(255,255,255,0.15);' +
        'border-radius: 12px; padding: 8px 12px 10px; position: relative;' +
        'display: flex; flex-direction: column; gap: 6px; overflow: hidden;' +
        'flex: 0 0 auto; box-sizing: border-box;' +
      '}' +
      '.matches .dba-pill-anchor { display: flex; justify-content: center; flex-shrink: 0; }' +
      '.matches .dba-pill {' +
        'position: static; transform: none; top: auto; left: auto;' +
        'background: var(--dba-pill-bg, transparent); color: var(--dba-pill-fg, inherit);' +
        'height: 16px; padding: 0 11px; margin: 0; box-sizing: border-box;' +
        'border-radius: 999px; font-size: 9px; font-weight: 600; line-height: 1;' +
        'white-space: nowrap; display: inline-flex; align-items: center; justify-content: center;' +
      '}' +
      '.matches .dba-pill-text { display: block; line-height: 1; transform: translateY(0.5px); }' +
      /* MPU team row: equal-width halves so crests sit at the same distance
         from the dash (AdPreview MatchRow parity). */
      '.matches {' +
        '--dba-mpu-crest: 20.7px;' +
        '--dba-mpu-crest-gap: 6px;' +
        '--dba-mpu-x-gap: 12px;' +
        '--dba-mpu-odds-inset: calc(var(--dba-mpu-crest) + var(--dba-mpu-crest-gap));' +
      '}' +
      '.matches .dba-teams { display: flex; align-items: center; gap: 0; margin-top: 0; font-size: 10px; font-weight: 600; min-width: 0; width: 100%; }' +
      '.matches .dba-teamblock {' +
        'display: flex; align-items: center; gap: var(--dba-mpu-crest-gap);' +
        'flex: 1 1 0; width: 0; min-width: 0;' +
      '}' +
      '.matches .dba-teamblock-home { justify-content: flex-end; }' +
      '.matches .dba-teamblock-away { justify-content: flex-start; }' +
      '.matches .dba-team-logo {' +
        'width: var(--dba-mpu-crest); height: var(--dba-mpu-crest);' +
        'flex: 0 0 var(--dba-mpu-crest); max-width: var(--dba-mpu-crest); max-height: var(--dba-mpu-crest);' +
        'object-fit: contain; object-position: center; box-sizing: border-box;' +
        'display: block; border-radius: 0; background: transparent;' +
        'filter: drop-shadow(0 1px 1px rgba(0,0,0,0.25));' +
      '}' +
      '.matches .dba-team-name-slot {' +
        'flex: 1 1 auto; min-width: 0; overflow: hidden;' +
        'display: flex; align-items: center;' +
      '}' +
      '.matches .dba-teamblock-home .dba-team-name-slot { justify-content: flex-end; }' +
      '.matches .dba-teamblock-away .dba-team-name-slot { justify-content: flex-start; }' +
      /* MPU: smaller type + 2-line clamp so long names fit beside inward crests. */
      '.matches .dba-team-name {' +
        'display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;' +
        'max-width: 100%; min-width: 0; line-height: 1.15;' +
        'overflow: hidden; text-overflow: ellipsis; white-space: normal;' +
        'overflow-wrap: break-word; word-break: normal;' +
      '}' +
      '.matches .dba-x { font-size: 11px; font-weight: 700; opacity: 0.65; flex: 0 0 auto; margin: 0 var(--dba-mpu-x-gap); }' +
      '.matches .dba-odds { display: flex; align-items: center; margin-top: 0; min-width: 0; min-height: 14px; font-size: 10px; font-weight: 700; line-height: 1.2; overflow: visible; width: 100%; flex-shrink: 0; }' +
      '.matches .dba-odd-slot { display: flex; align-items: center; min-width: 0; }' +
      '.matches .dba-odd-slot-home { flex: 1 1 0; width: 0; justify-content: flex-end; padding-right: var(--dba-mpu-odds-inset); box-sizing: border-box; }' +
      /* No font-size here — inherit from .dba-odds. A fixed 10px leaked through
         banner `display:contents` and made the draw (X) odd larger than 1/2. */
      '.matches .dba-odd-slot-draw { position: relative; flex: 0 0 auto; margin: 0 var(--dba-mpu-x-gap); font-weight: 700; line-height: 1.2; }' +
      '.matches .dba-odd-slot-draw:before { content: "\\2013"; visibility: hidden; }' +
      '.matches .dba-odd-slot-draw .dba-odd { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); }' +
      '.matches .dba-odd-slot-away { flex: 1 1 0; width: 0; justify-content: flex-start; padding-left: var(--dba-mpu-odds-inset); box-sizing: border-box; }' +
      '.matches .dba-odd { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; line-height: 1.2; }' +
      '.matches .dba-odd-label { font-size: 7px; font-weight: 800; color: #FFC107; line-height: 1.2; }' +
      '.matches .dba-v-gap { display: none; }' +
      /* Default: transparent wrapper so MPU/banner layout is unchanged. */
      '.matches .dba-card-body { display: contents; }' +
      '.ad-stack .matches { margin: 0; padding-top: 0; overflow: hidden; }' +
      '.ad-shell.legal-band .ad-stack .matches {' +
        '--dba-mpu-crest: 17.25px;' +
        '--dba-mpu-crest-gap: 5px;' +
        '--dba-mpu-x-gap: 10px;' +
      '}' +
      '.ad-shell.legal-band .ad-stack .matches .dba-slide { gap: 6px; }' +
      '.ad-shell.legal-band .ad-stack .matches .dba-card { border-radius: 11px; padding: 8px 10px 9px; gap: 4px; }' +
      '.ad-shell.legal-band .ad-stack .matches .dba-pill { padding: 0 10px; height: 14px; font-size: 8px; }' +
      '.ad-shell.legal-band .ad-stack .matches { flex: 0 0 auto; margin-top: 0; margin-bottom: 4px; padding-top: 0; overflow: hidden; }' +
      '.ad-shell.legal-band .ad-stack .matches .dba-teams { gap: 0; margin-top: 0; font-size: 9px; }' +
      '.ad-shell.legal-band .ad-stack .matches .dba-x { font-size: 10px; }' +
      '.ad-shell.legal-band .ad-stack .matches .dba-odds { margin-top: 0; font-size: 9px; }' +
      '.ad-shell.legal-band .ad-stack .matches .dba-odd-label { font-size: 6px; }' +
      /* flex-start: do not center the wide track or slides sit half-off. */
      '.matches[data-layout="banner"] {' +
        'display: flex; align-items: stretch; justify-content: flex-start;' +
        'overflow: hidden; min-height: 0; height: 100%;' +
      '}' +
      '.matches[data-layout="banner"] .dba-track { height: 100%; margin: 0; }' +
      '.matches[data-layout="banner"] .dba-slide { gap: 0; justify-content: flex-start; height: 100%; overflow: hidden; }' +
      /* Welcome: JS sizes the slide to (shell − legal); center inside that box. */
      '.matches[data-layout="banner"] .dba-slide.dba-slide-welcome {' +
        'justify-content: center; align-items: center; gap: 1px; padding: 0;' +
        'box-sizing: border-box;' +
      '}' +
      '.ad-shell.dba-on-welcome .matches[data-layout="banner"] {' +
        'padding-top: 0; padding-bottom: 0;' +
      '}' +
      '.matches[data-layout="banner"] .dba-card {' +
        'background: transparent; border: none; border-radius: 0; padding: 0;' +
        'display: flex; flex-direction: column; align-items: stretch;' +
        /* Stack sized for a 2-line legal strip (~17px clear → ~31px content). */
        'justify-content: flex-start; gap: 0.5px; height: 100%; box-sizing: border-box;' +
        'position: relative; overflow: hidden;' +
      '}' +
      '.matches[data-layout="banner"] .dba-pill-anchor {' +
        'display: block; position: relative; height: 8px; flex-shrink: 0;' +
      '}' +
      /* Date pill: left edge of the match column (not centred on the dash). */
      '.matches[data-layout="banner"] .dba-pill {' +
        'position: absolute; top: 0; left: 0; transform: none;' +
        'height: 100%; box-sizing: border-box; padding: 0 5px; margin: 0;' +
        'display: inline-flex; align-items: center; justify-content: center;' +
        'font-size: 6px; font-weight: 600; line-height: 1; white-space: nowrap;' +
      '}' +
      '.matches[data-layout="banner"] .dba-v-gap { display: none; }' +
      '.matches[data-layout="banner"] .dba-teams {' +
        'position: relative; justify-content: center; gap: 0; margin-top: 0; font-size: 7px;' +
        'flex-shrink: 0; width: 100%; min-width: 0; min-height: 20px;' +
      '}' +
      '.matches[data-layout="banner"] .dba-teamblock {' +
        /* width:auto — must override MPU `width:0` or left/right collapse the box
           and team names render at 0px (crests alone look "missing" in GAM). */
        'position: absolute; top: 0; bottom: 0; flex: none;' +
        'width: auto; max-width: none; min-width: 0; gap: 3px;' +
        'overflow: hidden; box-sizing: border-box;' +
      '}' +
      '.matches[data-layout="banner"] .dba-teamblock-home { left: 0; right: 50%; }' +
      '.matches[data-layout="banner"] .dba-teamblock-away { left: 50%; right: 0; }' +
      '.matches[data-layout="banner"] .dba-team-name-slot {' +
        'flex: 1 1 auto; min-width: 0; overflow: hidden;' +
        'display: flex; align-items: center;' +
      '}' +
      '.matches[data-layout="banner"] .dba-team-name {' +
        'display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;' +
        'max-width: 100%; min-width: 0; line-height: 1.05;' +
        'overflow: hidden; text-overflow: ellipsis; white-space: normal;' +
        'overflow-wrap: break-word; word-break: normal;' +
      '}' +
      '.matches[data-layout="banner"] .dba-team-logo {' +
        'width: 20px; height: 20px; flex: 0 0 20px;' +
        'max-width: 20px; max-height: 20px; filter: none;' +
      '}' +
      '.matches[data-layout="banner"] .dba-x {' +
        'position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);' +
        'font-size: 7.5px; opacity: 0.6; margin: 0; flex: 0 0 auto; z-index: 1; line-height: 1;' +
      '}' +
      '.matches[data-layout="banner"] .dba-odds {' +
        'position: relative; height: 7.5px; display: block; margin-top: 0;' +
        'font-size: 6.5px; font-weight: 600; line-height: 1; flex-shrink: 0;' +
      '}' +
      '.matches[data-layout="banner"] .dba-odd-slot { display: contents; }' +
      '.matches[data-layout="banner"] .dba-odd-slot-draw {' +
        'font-size: inherit; font-weight: inherit; line-height: inherit; margin: 0;' +
      '}' +
      '.matches[data-layout="banner"] .dba-odd-slot-draw:before { content: none; }' +
      '.matches[data-layout="banner"] .dba-odd,' +
      '.matches[data-layout="banner"] .dba-odd-slot-draw .dba-odd {' +
        'position: absolute; top: 0; left: 0; transform: translateX(-50%);' +
        'gap: 1.5px; font-size: 6.5px; font-weight: 600; line-height: 1;' +
        'align-items: baseline;' +
      '}' +
      '.matches[data-layout="banner"] .dba-odd-val,' +
      '.matches[data-layout="banner"] .dba-odd-slot-draw .dba-odd-val {' +
        'font-size: 6.5px; font-weight: 600; line-height: 1;' +
      '}' +
      '.matches[data-layout="banner"] .dba-odd-label,' +
      '.matches[data-layout="banner"] .dba-odd-slot-draw .dba-odd-label {' +
        'font-size: 5px; font-weight: 600; line-height: 1;' +
      '}' +
      '.ad-shell.legal-band .matches[data-layout="banner"] .dba-card { gap: 0.5px; }' +
      '.ad-shell.legal-band .matches[data-layout="banner"] .dba-pill-anchor { height: 7px; }' +
      '.ad-shell.legal-band .matches[data-layout="banner"] .dba-pill { padding: 0 2.5px; font-size: 5px; left: 0; transform: none; }' +
      '.ad-shell.legal-band .matches[data-layout="banner"] .dba-teams { gap: 2px; font-size: 6px; min-height: 17px; }' +
      '.ad-shell.legal-band .matches[data-layout="banner"] .dba-team-logo { width: 17px; height: 17px; flex-basis: 17px; max-width: 17px; max-height: 17px; }' +
      '.ad-shell.legal-band .matches[data-layout="banner"] .dba-x { font-size: 6px; }' +
      '.ad-shell.legal-band .matches[data-layout="banner"] .dba-odds { height: 6.5px; font-size: 5.5px; font-weight: 600; }' +
      '.ad-shell.legal-band .matches[data-layout="banner"] .dba-odd,' +
      '.ad-shell.legal-band .matches[data-layout="banner"] .dba-odd-val { font-size: 5.5px; font-weight: 600; }' +
      '.ad-shell.legal-band .matches[data-layout="banner"] .dba-odd-label { font-size: 4px; font-weight: 600; }' +
      '.matches[data-layout="interstitial"] { flex: 1 1 0; min-height: 0; }' +
      '.matches[data-layout="interstitial"] .dba-track { min-height: 0; height: 100%; }' +
      '.matches[data-layout="interstitial"] .dba-slide {' +
        'height: 100%; min-height: 0; box-sizing: border-box;' +
        'display: flex; flex-direction: column; justify-content: flex-start;' +
        'align-items: stretch; gap: var(--dba-card-gap, 12px); overflow: hidden;' +
        /* Side pad so neighbouring slides don't kiss mid-swipe. */
        'padding-left: var(--dba-int-slide-pad-x, 8px);' +
        'padding-right: var(--dba-int-slide-pad-x, 8px);' +
      '}' +
      '.matches[data-layout="interstitial"] .dba-slide-welcome {' +
        'gap: 0; padding-left: 0; padding-right: 0;' +
      '}' +
      '.matches[data-layout="interstitial"] .dba-card {' +
        'flex: 0 0 auto; min-height: 0; margin: 0;' +
        'box-sizing: border-box;' +
        'background: var(--dba-card-bg, rgba(255,255,255,0.85));' +
        'color: var(--dba-card-fg, inherit);' +
        'border-radius: 1.4em; padding: var(--dba-int-pad-top, 8px) 3.5% 10px; gap: 0; overflow: hidden;' +
        'display: flex; flex-direction: column; justify-content: flex-start;' +
        /* Match MPU: names outer, crests inward, odds under crests. */
        '--dba-mpu-crest: var(--dba-int-crest, 48px);' +
        '--dba-mpu-crest-gap: 8px;' +
        '--dba-mpu-x-gap: 10px;' +
        '--dba-mpu-odds-inset: calc(var(--dba-mpu-crest) + var(--dba-mpu-crest-gap));' +
      '}' +
      /* Legacy sep nodes (older snippets) — hide so CSS gap is the only spacer. */
      '.matches[data-layout="interstitial"] .dba-card-sep { display: none !important; height: 0 !important; min-height: 0 !important; flex: 0 0 0 !important; }' +
      '.matches[data-layout="interstitial"] .dba-card + .dba-card { margin-top: 0; }' +
      '.matches[data-layout="interstitial"] .dba-card:last-child { margin-bottom: 0; }' +
      /* Pill height/font/pad mirror AdPreview interstitial (px, not em). */
      '.matches[data-layout="interstitial"] .dba-pill {' +
        'position: static; transform: none; top: auto; left: auto;' +
        'height: var(--dba-int-pill-h, 16px); min-height: var(--dba-int-pill-h, 16px);' +
        'max-height: var(--dba-int-pill-h, 16px);' +
        'padding: 0 var(--dba-int-pill-pad, 11px);' +
        'font-size: var(--dba-int-pill, 10px); font-weight: 600; line-height: 1;' +
        'flex: 0 0 auto; box-sizing: border-box;' +
      '}' +
      '.matches[data-layout="interstitial"] .dba-v-gap { display: none; }' +
      '.matches[data-layout="interstitial"] .dba-card-body {' +
        'display: flex; flex-direction: column; justify-content: center;' +
        'flex: 1 1 auto; min-height: 0; width: 100%;' +
        'gap: var(--dba-int-pillgap, 8px);' +
      '}' +
      '.matches[data-layout="interstitial"] .dba-teams {' +
        'font-size: var(--dba-int-team, 20px); font-weight: 600;' +
        'color: var(--dba-card-fg, inherit);' +
      '}' +

      '.matches[data-layout="interstitial"] .dba-team-name {' +
        'font-size: inherit; font-weight: 500; line-height: 1.15;' +
        'display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;' +
        'white-space: normal; overflow-wrap: break-word; overflow: hidden; text-overflow: ellipsis;' +
        'max-height: calc(var(--dba-int-team, 16px) * 1.15 * 2);' +
      '}' +
      '.matches[data-layout="interstitial"] .dba-x {' +
        'font-size: calc(var(--dba-int-team, 20px) * 0.8); font-weight: 700; opacity: 0.75;' +
        'letter-spacing: 0.02em; color: var(--dba-card-fg, inherit);' +
      '}' +
      '.ad-shell .matches[data-layout="interstitial"] .dba-team-logo {' +
        'flex: 0 0 var(--dba-int-crest, 48px) !important; width: var(--dba-int-crest, 48px) !important;' +
        'height: var(--dba-int-crest, 48px) !important; max-width: var(--dba-int-crest, 48px) !important;' +
        'max-height: var(--dba-int-crest, 48px) !important;' +
        'object-fit: contain; border-radius: 0 !important; background: transparent !important;' +
      '}' +
      '.matches[data-layout="interstitial"] .dba-team-logo {' +
        'flex: 0 0 var(--dba-int-crest, 48px); width: var(--dba-int-crest, 48px); height: var(--dba-int-crest, 48px);' +
        'max-width: var(--dba-int-crest, 48px); max-height: var(--dba-int-crest, 48px);' +
        'object-fit: contain; border-radius: 0; background: transparent;' +
      '}' +
      '.matches[data-layout="interstitial"] .dba-odds {' +
        'flex: 0 0 auto; min-height: 0; margin-top: 0;' +
        'display: flex; align-items: center; justify-content: stretch;' +
        'width: 100%; min-width: 0; gap: 0; overflow: hidden;' +
        'font-size: var(--dba-int-odds-text, 18px); font-weight: 700;' +
        'color: var(--dba-odds-text-color, inherit);' +
      '}' +
      '.matches[data-layout="interstitial"] .dba-odd-label {' +
        'font-size: calc(var(--dba-int-odds-text, 18px) * 0.68);' +
      '}' +
      '.matches[data-layout="interstitial"] .dba-odd-val {' +
        'font-size: var(--dba-int-odds-text, 18px); font-weight: 700;' +
        'color: var(--dba-odds-text-color, inherit);' +
      '}' +
      '.ad-shell.legal-band .matches[data-layout="interstitial"] {' +
        'flex: 1 1 0; min-height: 0; margin: 0; padding-top: 0; overflow: hidden;' +
      '}' +
      '.ad-shell.legal-band .matches[data-layout="interstitial"] .dba-slide {' +
        'gap: var(--dba-card-gap-tight, 10px);' +
      '}' +
      '.ad-shell.legal-band .matches[data-layout="interstitial"] .dba-slide-welcome { gap: 0; }' +
      '.ad-shell.legal-band .matches[data-layout="interstitial"] .dba-card + .dba-card { margin-top: 0; }' +
      '.ad-shell.legal-band .matches[data-layout="interstitial"] ~ .cta-zone {' +
        'flex: 0 0 auto; flex-shrink: 0; position: relative; z-index: 2;' +
      '}' +
      '.ad-shell.legal-band .matches[data-layout="interstitial"] ~ .cta-zone .cta {' +
        'position: relative; left: auto; right: auto; bottom: auto; margin-top: 0;' +
        'border-radius: 10px;' +
      '}' +
      '.ad .dba-dots, .ad-shell > .dba-dots-shell { display: flex; justify-content: center; align-items: center; flex-shrink: 0; pointer-events: none; color: inherit; }' +
      '.ad .dba-dot, .ad-shell > .dba-dots-shell .dba-dot { display: inline-block; border-radius: 999px; background: currentColor; opacity: 0.35; transition: width 0.3s, opacity 0.3s; }' +
      '.ad .dba-dot-active, .ad-shell > .dba-dots-shell .dba-dot-active { opacity: 1; }' +
      '.ad-shell > .dba-dots-shell[data-layout="mpu"] { position: absolute; left: 0; right: 0; bottom: 12px; height: 10px; margin-top: 0; gap: 6px; z-index: 5; }' +
      '.ad-shell > .dba-dots-shell[data-layout="mpu"] .dba-dot { height: 4px; width: 4px; }' +
      '.ad-shell > .dba-dots-shell[data-layout="mpu"] .dba-dot-active { width: 9.6px; }' +
      '.ad-shell.legal-strip > .dba-dots-shell[data-layout="mpu"] { bottom: 18px; }' +
      '.ad-shell.legal-band > .dba-dots-shell[data-layout="mpu"] { bottom: 29px; }' +
      '.ad .dba-dots[data-layout="mpu"] { position: absolute; left: 0; right: 0; bottom: 12px; height: 10px; margin-top: 0; gap: 6px; z-index: 2; }' +
      '.ad .dba-dots[data-layout="mpu"] .dba-dot { height: 4px; width: 4px; }' +
      '.ad .dba-dots[data-layout="mpu"] .dba-dot-active { width: 9.6px; }' +
      '.ad-shell.legal-strip .ad .dba-dots[data-layout="mpu"] { bottom: 18px; }' +
      '.ad-shell.legal-strip .ad-stack ~ .cta { bottom: 32px; }' +
      '.ad-shell.legal-band .ad-stack ~ .cta { position: absolute; left: 12px; right: 12px; bottom: 43px; margin-top: 0; z-index: 2; }' +
      '.ad .dba-dots[data-layout="interstitial"] { height: 2.8em; min-height: 10px; max-height: 4%; margin: 0.6% 0; gap: 0.8em; }' +
      '.ad .dba-dots[data-layout="interstitial"] .dba-dot { height: 0.8em; width: 0.8em; min-height: 4px; min-width: 4px; }' +
      '.ad .dba-dots[data-layout="interstitial"] .dba-dot-active { width: 1.6em; min-width: 8px; }' +
      '.ad .cta-zone > .dba-dots[data-layout="interstitial"] + .cta { margin-top: 0; }' +
      '.ad-shell.legal-band .ad .dba-dots[data-layout="interstitial"] { margin: 0.6% 0; }';
    var s = el('style', { id: 'dba-runtime-styles' });
    s.textContent = css;
    (document.head || document.documentElement).appendChild(s);
  }

  function renderCard(m, layout) {
    // Primary shape (AdsGeneratorService /GetPayload).
    var comps = Array.isArray(m.Comps) ? m.Comps : null;
    var lines = Array.isArray(m.Lines) ? m.Lines : null;
    var opts  = lines && lines[0] && Array.isArray(lines[0].Options) ? lines[0].Options : null;

    // Fallback shape (React-preview/DBA_SAMPLE_MATCHES).
    if (!comps && m.home && m.away) {
      comps = [
        { ID: m.home.id != null ? m.home.id : null, Name: m.home.name || m.home.Name },
        { ID: m.away.id != null ? m.away.id : null, Name: m.away.name || m.away.Name },
      ];
    }
    var odds;
    if (opts) {
      odds = opts.slice().sort(function (a, b) { return (a.Num || 0) - (b.Num || 0); })
                  .map(function (o) { return o.Rate; });
    } else if (Array.isArray(m.odds)) {
      odds = m.odds;
    } else {
      odds = [m.homeOdds, m.drawOdds, m.awayOdds].filter(function (v) { return v != null; });
    }

    var pillText = fmtKickoff(m.ISOStartTime) || m.FormatedStartTime || m.STime || m.date || '';
    if (!comps) comps = [];

    // MPU / banner / interstitial share the same card geometry:
    // names on the outer edges, crests inward, odds under the crests.
    var labels = ['1', 'X', '2'];
    var slots = ['home', 'draw', 'away'];
    var oddNodes = odds.filter(function (v) { return v != null; }).map(function (o, i) {
      return el('div', { 'class': 'dba-odd-slot dba-odd-slot-' + (slots[i] || 'home') }, [
        el('span', { 'class': 'dba-odd' }, [
          el('span', { 'class': 'dba-odd-label', text: labels[i] || '' }),
          el('span', { 'class': 'dba-odd-val', text: fmtOdd(o) }),
        ]),
      ]);
    });
    var vsText = layout === 'interstitial' ? 'VS' : '\u2013';

    return el('div', { 'class': 'dba-card' }, [
      el('div', { 'class': 'dba-pill-anchor' }, [
        el('div', { 'class': 'dba-pill' }, [
          el('span', { 'class': 'dba-pill-text', text: pillText }),
        ]),
      ]),
      el('div', { 'class': 'dba-v-gap' }),
      el('div', { 'class': 'dba-card-body' }, [
        el('div', { 'class': 'dba-teams' }, [
          teamBlock(comps[0], 'home', layout),
          el('span', { 'class': 'dba-x', text: vsText }),
          teamBlock(comps[1], 'away', layout),
        ]),
        el('div', { 'class': 'dba-v-gap' }),
        el('div', { 'class': 'dba-odds' }, oddNodes),
      ]),
    ]);
  }

  function buildSlides(games, perSlide, layout) {
    var slides = [];
    for (var i = 0; i < games.length; i += perSlide) {
      var slide = el('div', { 'class': 'dba-slide' });
      var page = games.slice(i, i + perSlide);
      for (var j = 0; j < page.length; j++) slide.appendChild(renderCard(page[j], layout));
      slides.push(slide);
    }
    return slides;
  }

  function readLogoBgUrl() {
    var logoEl = document.querySelector('.ad .logo');
    if (!logoEl) return '';
    try {
      var bg = window.getComputedStyle(logoEl).backgroundImage || '';
      var m = bg.match(/url\(["']?(.*?)["']?\)/i);
      return m ? m[1] : '';
    } catch (e) {
      return '';
    }
  }

  /** Welcome offer as carousel slide 0 — baked via data-welcome-* on .matches. */
  function buildWelcomeSlide(node) {
    if (!node || node.getAttribute('data-welcome') !== '1') return null;
    var headline = node.getAttribute('data-welcome-headline') || '';
    var subtext = node.getAttribute('data-welcome-subtext') || '';
    var terms = node.getAttribute('data-welcome-terms') || '';
    var pillText = node.getAttribute('data-welcome-pill') || 'Welcome offer';
    var pillBg = node.getAttribute('data-welcome-pill-bg') || '#FFC107';
    var pillFg = node.getAttribute('data-welcome-pill-fg') || '#000000';
    var logoUrl = readLogoBgUrl();
    var logoStyle = logoUrl ? { backgroundImage: 'url("' + logoUrl + '")' } : {};
    var top = el('div', { 'class': 'dba-welcome-top' }, [
      el('div', { 'class': 'dba-welcome-logo', style: logoStyle }),
      el('div', {
        'class': 'dba-welcome-pill',
        style: { background: pillBg, color: pillFg },
        text: pillText,
      }),
    ]);
    var copyKids = [];
    if (headline) copyKids.push(el('div', { 'class': 'dba-welcome-head', text: headline }));
    if (subtext) copyKids.push(el('div', { 'class': 'dba-welcome-sub', text: subtext }));
    if (terms) copyKids.push(el('div', { 'class': 'dba-welcome-terms', text: terms }));
    return el('div', { 'class': 'dba-slide dba-slide-welcome' }, [
      top,
      el('div', { 'class': 'dba-welcome-copy' }, copyKids),
    ]);
  }

  function syncBannerLegalClear(node) {
    if (!node || node.getAttribute('data-layout') !== 'banner') return;
    var shell = node.closest ? node.closest('.ad-shell') : null;
    if (!shell) return;
    var legal = shell.querySelector('.legal');
    var clear = 0;
    if (legal && !legal.classList.contains('legal-hidden')) {
      var lh = legal.getBoundingClientRect().height;
      if (shell.classList.contains('legal-band')) {
        clear = Math.max(
          lh > 0 ? Math.ceil(lh) : 0,
          12,
          Math.round((shell.clientHeight || 50) * 0.1)
        );
      } else if (shell.classList.contains('legal-strip')) {
        // Banner legal is forced to one line (see banner.html) so odds keep room.
        // 14px floor matches the Android-safe 13px strip + 1px pad.
        clear = Math.max(lh > 0 ? Math.ceil(lh) + 1 : 0, 13, 14);
      } else if (lh > 0) {
        clear = Math.ceil(lh) + 1;
      } else {
        clear = 10;
      }
    }
    node.style.setProperty('--dba-banner-legal-clear', clear + 'px');
    // Keep logo/CTA clear of the same strip.
    var ad = shell.querySelector('.ad');
    if (ad && clear > 0) {
      var logo = ad.querySelector('.logo-wrap');
      var cta = ad.querySelector('.cta-wrap');
      if (logo) logo.style.paddingBottom = clear + 'px';
      if (cta) cta.style.paddingBottom = clear + 'px';
    }
  }

  function syncLayoutClass(shell, node) {
    if (!shell) return;
    var layout = (node && node.getAttribute && node.getAttribute('data-layout'))
      || (shell.querySelector('.matches') && shell.querySelector('.matches').getAttribute('data-layout'))
      || '';
    var prev = shell.className || '';
    shell.className = prev.replace(/\bdba-layout-\w+/g, '').replace(/\s+/g, ' ').trim();
    if (layout) shell.classList.add('dba-layout-' + layout);
  }

  function syncWelcomeChrome(node, activeIdx) {
    var shell = node && node.closest ? node.closest('.ad-shell') : null;
    var hasWelcome = !!(node && node.getAttribute('data-welcome') === '1');
    if (shell) {
      syncLayoutClass(shell, node);
      if (hasWelcome) shell.classList.add('dba-has-welcome');
      else shell.classList.remove('dba-has-welcome');
      if (hasWelcome && activeIdx === 0) shell.classList.add('dba-on-welcome');
      else shell.classList.remove('dba-on-welcome');
    }
    syncBannerLegalClear(node);
    var ad = node && node.closest ? node.closest('.ad') : null;
    var cta = ad && ad.querySelector ? ad.querySelector('.cta') : null;
    if (!cta) return;
    if (!cta.getAttribute('data-cta-default')) {
      cta.setAttribute('data-cta-default', (cta.textContent || '').trim());
    }
    var welcomeCta = node.getAttribute('data-welcome-cta') || '';
    var defCta = cta.getAttribute('data-cta-default') || '';
    if (hasWelcome && activeIdx === 0 && welcomeCta) cta.textContent = welcomeCta;
    else if (defCta) cta.textContent = defCta;
  }

  function dotLayoutKey(node) {
    var layout = node.getAttribute('data-layout');
    if (layout === 'banner') return null;
    return layout === 'interstitial' ? 'interstitial' : 'mpu';
  }

  function removeDots(node) {
    var shell = node.closest('.ad-shell');
    if (shell) {
      var shellDots = shell.querySelector('.dba-dots-shell');
      if (shellDots) shellDots.parentNode.removeChild(shellDots);
    }
    var ad = node.closest('.ad');
    if (!ad) return;
    var existing = ad.querySelector('.dba-dots');
    if (existing) existing.parentNode.removeChild(existing);
  }

  function mountDots(node, slideCount) {
    removeDots(node);
    var layoutKey = dotLayoutKey(node);
    if (!layoutKey || slideCount < 2) return null;

    var shell = node.closest('.ad-shell');
    var ad = node.closest('.ad');
    if (!shell && !ad) return null;

    var dots = el('div', { 'class': 'dba-dots', 'data-layout': layoutKey });
    for (var i = 0; i < slideCount; i++) {
      dots.appendChild(el('span', { 'class': 'dba-dot' + (i === 0 ? ' dba-dot-active' : '') }));
    }

    // MPU: shell (absolute) so SafeFrame does not drop dots inside the click <a>.
    // Interstitial: in-flow before the CTA (between match cards and button).
    if (layoutKey === 'interstitial' && ad) {
      var ctaZone = ad.querySelector('.cta-zone');
      var cta = ad.querySelector('.cta');
      var matches = ad.querySelector('.matches');
      if (ctaZone && cta) ctaZone.insertBefore(dots, cta);
      else if (matches) ad.insertBefore(dots, matches.nextSibling);
      else if (ctaZone) ad.insertBefore(dots, ctaZone);
      else if (cta) ad.insertBefore(dots, cta);
      else ad.appendChild(dots);
    } else if (shell) {
      dots.classList.add('dba-dots-shell');
      var legal = shell.querySelector('.legal');
      if (legal) shell.insertBefore(dots, legal);
      else shell.appendChild(dots);
      if (ad) {
        try {
          var c = window.getComputedStyle(ad).color;
          if (c) dots.style.color = c;
        } catch (e) { /* preview iframe */ }
      }
    } else if (ad) {
      var ctaEl = ad.querySelector('.cta');
      if (ctaEl) ad.insertBefore(dots, ctaEl.nextSibling);
      else ad.appendChild(dots);
    }
    return dots;
  }

  function updateDots(dotsEl, activeIdx) {
    if (!dotsEl) return;
    var dots = dotsEl.querySelectorAll('.dba-dot');
    for (var i = 0; i < dots.length; i++) {
      if (i === activeIdx) dots[i].classList.add('dba-dot-active');
      else dots[i].classList.remove('dba-dot-active');
    }
  }

  // Mount slides into `node`. When there's more than one slide, run an
  // infinite-forward carousel: animate to a clone of slide 0 sitting at the
  // end of the track, then drop the transition and reset to 0. The snap is
  // invisible because both endpoints render the same content.
  //
  // Pixel transforms (not %) — GAM SafeFrame / line-item preview often gives
  // the %-of-track model a 0-width first layout pass, so the carousel looks
  // frozen even though setInterval is firing.
  function mountCarousel(node, slides, intervalMs, transitionMs) {
    if (node._dbaCarouselTimer) {
      clearInterval(node._dbaCarouselTimer);
      node._dbaCarouselTimer = null;
    }
    if (node._dbaCarouselRo) {
      try { node._dbaCarouselRo.disconnect(); } catch (e) {}
      node._dbaCarouselRo = null;
    }
    node._dbaRelayout = null;
    // Drop swipe listeners from a prior mount (sample → live feed remount).
    // Stale closures otherwise advance a detached track and swipe looks dead.
    if (typeof node._dbaSwipeCleanup === 'function') {
      try { node._dbaSwipeCleanup(); } catch (e) {}
      node._dbaSwipeCleanup = null;
    }
    node._dbaSwipeBound = false;
    while (node.firstChild) node.removeChild(node.firstChild);
    if (!slides.length) {
      removeDots(node);
      return;
    }

    var track = el('div', { 'class': 'dba-track' });
    for (var i = 0; i < slides.length; i++) track.appendChild(slides[i]);
    node.appendChild(track);

    var n = slides.length;
    var dotsEl = mountDots(node, n);
    var pos = 0;
    var sliding = n >= 2;

    if (sliding) track.appendChild(slides[0].cloneNode(true));

    function measure() {
      var w = node.clientWidth || node.offsetWidth || 0;
      var h = node.clientHeight || node.offsetHeight || 0;
      if (node.getAttribute('data-layout') === 'banner') {
        var shell = node.closest && node.closest('.ad-shell');
        var shellH = shell ? (shell.clientHeight || 0) : 0;
        // Cap at the shell — logo wordmarks must not inflate the grid row.
        if (shellH > 0) {
          node.style.maxHeight = shellH + 'px';
          if (h > shellH) h = shellH;
        }
      }
      return { w: w, h: h };
    }

    function bannerSlideHeight() {
      syncBannerLegalClear(node);
      var shell = node.closest && node.closest('.ad-shell');
      var shellH = shell ? (shell.clientHeight || 50) : 50;
      var clear = parseFloat(getComputedStyle(node).getPropertyValue('--dba-banner-legal-clear')) || 0;
      var onWelcome = !!(shell && shell.classList.contains('dba-on-welcome'));
      // Match slides keep top pad (date pill); welcome drops it via CSS.
      var padT = onWelcome ? 0 : (parseFloat(getComputedStyle(node).paddingTop) || 0);
      // Matches bottom pad clears the legal strip so odds never sit under it.
      node.style.paddingBottom = onWelcome ? '0px' : (clear + 'px');
      return Math.max(1, Math.round(shellH - clear - padT));
    }

    function applyLayout(w, h) {
      if (!(w > 0)) return;
      var kids = track.children;
      var count = kids.length;
      var shell = node.closest && node.closest('.ad-shell');
      var isBanner = node.getAttribute('data-layout') === 'banner';
      // Fill height only while the welcome slide is active (expanded stack),
      // or for interstitial/banner. Match MPU slides stay content-sized so
      // cards are not flex-shrunk and odds stay visible.
      var fillH = h > 0 && (
        (shell && shell.classList.contains('dba-on-welcome'))
        || node.getAttribute('data-layout') === 'interstitial'
        || isBanner
      );
      var bannerH = isBanner ? bannerSlideHeight() : 0;
      for (var s = 0; s < count; s++) {
        kids[s].style.flex = '0 0 ' + w + 'px';
        kids[s].style.width = w + 'px';
        kids[s].style.minWidth = w + 'px';
        kids[s].style.maxWidth = w + 'px';
        kids[s].style.boxSizing = 'border-box';
        if (isBanner) {
          // Explicit px height (not %) so welcome justify-content:center works
          // and match cards get a box that ends above the legal strip.
          kids[s].style.height = bannerH + 'px';
          kids[s].style.minHeight = bannerH + 'px';
          kids[s].style.maxHeight = bannerH + 'px';
        } else if (fillH) {
          kids[s].style.height = h + 'px';
          kids[s].style.minHeight = h + 'px';
        } else if (!sliding && node.getAttribute('data-layout') === 'interstitial') {
          kids[s].style.height = '100%';
        } else {
          kids[s].style.height = '';
          kids[s].style.minHeight = '';
        }
      }
      track.style.width = (count * w) + 'px';
      if (isBanner) {
        track.style.height = bannerH + 'px';
      } else {
        track.style.height = fillH ? (h + 'px') : '';
      }
    }

    function setActive(idx) {
      var real = ((idx % n) + n) % n;
      updateDots(dotsEl, real);
      // Sync stack geometry immediately (welcome expand on/off) so the next
      // measure() sees the correct matches height before goTo.
      if (node._dbaChromeTimer) {
        clearTimeout(node._dbaChromeTimer);
        node._dbaChromeTimer = null;
      }
      syncWelcomeChrome(node, real);
      // Logo / stack chrome toggles change matches width — force reflow so
      // goTo() does not size slides to the pre-toggle viewport.
      void node.offsetWidth;
    }

    function goTo(p, withTransition) {
      // Track is [0 .. n] where n is the end clone of slide 0. Never translate
      // past that — empty frames (logo+CTA only) are always a programming error.
      if (p < 0) p = 0;
      if (p > n) p = n;
      void node.offsetWidth;
      var m = measure();
      if (!(m.w > 0)) return;
      applyLayout(m.w, m.h);
      var tx = 'translate3d(-' + (p * m.w) + 'px, 0, 0)';
      track.style.transition = withTransition
        ? ('transform ' + transitionMs + 'ms cubic-bezier(0.32, 0.72, 0.24, 1)')
        : 'none';
      track.style.webkitTransform = tx;
      track.style.transform = tx;
    }

    /** Finish infinite-forward loop: end clone → real slide 0 (no empty frame). */
    function snapFromClone() {
      pos = 0;
      setActive(0);
      goTo(0, false);
      void track.offsetWidth;
      scheduleAlign(node);
      animating = false;
      node._dbaAnimTimer = null;
    }

    function restartTimer() {
      if (!sliding) return;
      if (node._dbaCarouselTimer) clearInterval(node._dbaCarouselTimer);
      node._dbaCarouselTimer = setInterval(advance, intervalMs);
    }

    function clearAnimTimer() {
      if (node._dbaAnimTimer) {
        clearTimeout(node._dbaAnimTimer);
        node._dbaAnimTimer = null;
      }
    }

    function finishAnimLater() {
      clearAnimTimer();
      node._dbaAnimTimer = setTimeout(function () {
        node._dbaAnimTimer = null;
        animating = false;
      }, transitionMs + 30);
    }

    function advance(fromSwipe) {
      if (!sliding) return;
      if (animating && !fromSwipe) return;
      // End clone (or past it): swipe must land on real slide 0 — never step
      // into empty frames past the track (logo+CTA only). Matches autoplay,
      // which refuses to advance while the wrap animation is in flight.
      if (pos >= n) {
        clearAnimTimer();
        snapFromClone();
        if (fromSwipe) restartTimer();
        return;
      }
      // Swipe interrupts in-flight autoplay so the carousel never feels "stuck".
      if (animating && fromSwipe) {
        clearAnimTimer();
        track.style.transition = 'none';
        goTo(pos, false);
        void track.offsetWidth;
        animating = false;
      }
      animating = true;
      pos += 1;
      if (pos > n) {
        snapFromClone();
        if (fromSwipe) restartTimer();
        return;
      }
      setActive(pos);
      goTo(pos, true);
      scheduleAlign(node);
      if (pos === n) {
        // Last games → first slide (clone), then snap to real index 0.
        clearAnimTimer();
        node._dbaAnimTimer = setTimeout(snapFromClone, transitionMs + 30);
      } else {
        finishAnimLater();
      }
    }

    // Infinite-carousel previous: from slide 0, jump to the end clone then
    // animate onto the last real slide (mirrors production carousel.js).
    function retreat(fromSwipe) {
      if (!sliding) return;
      if (animating && !fromSwipe) return;
      if (animating && fromSwipe) {
        clearAnimTimer();
        track.style.transition = 'none';
        if (pos >= n) snapFromClone();
        else {
          goTo(pos, false);
          void track.offsetWidth;
          animating = false;
        }
      }
      if (pos > n) snapFromClone();
      animating = true;
      if (pos <= 0) {
        goTo(n, false);
        void track.offsetWidth;
        pos = n - 1;
      } else {
        pos--;
      }
      setActive(pos);
      goTo(pos, true);
      scheduleAlign(node);
      finishAnimLater();
    }

    function start(attempt) {
      // Apply welcome chrome before first measure so offer slide fills top→CTA.
      setActive(0);
      var m = measure();
      if (!(m.w > 0) && attempt < 60) {
        setTimeout(function () { start(attempt + 1); }, 50);
        return;
      }
      applyLayout(Math.max(m.w, 1), m.h);
      goTo(0, false);
      scheduleAlign(node);
      if (!sliding) return;
      restartTimer();
      bindSwipe();
    }

    // Swipe: touch listeners are required on Android GAM WebViews (pointer
    // streams often get pointercancel from the wrapping <a>). Mouse/pen still
    // use pointer events. Commit on finger-up so a cancelled mid-fling still
    // advances when the horizontal threshold was met.
    var animating = false;
    var swipeX = null;
    var swipeY = null;
    var swipeLastX = null;
    var swipeLastY = null;
    var swiped = false;
    var swipeArmed = false;
    var swipePointerId = null;
    var swipeAxis = null; // 'x' | 'y' once decided
    var SWIPE_MIN = 28;

    function pointInShell(clientX, clientY) {
      var shell = node.closest && node.closest('.ad-shell');
      var box = (shell || node).getBoundingClientRect();
      return clientX >= box.left && clientX <= box.right
        && clientY >= box.top && clientY <= box.bottom;
    }

    function resetSwipeTracking() {
      swipeArmed = false;
      swipeAxis = null;
      swipeX = null;
      swipeY = null;
      swipeLastX = null;
      swipeLastY = null;
      swipePointerId = null;
    }

    function onSwipeStart(clientX, clientY) {
      if (!pointInShell(clientX, clientY)) {
        resetSwipeTracking();
        return;
      }
      swipeArmed = true;
      swipeAxis = null;
      swipeX = clientX;
      swipeY = clientY;
      swipeLastX = clientX;
      swipeLastY = clientY;
      swiped = false;
    }

    function commitSwipe(dx) {
      swiped = true;
      resetSwipeTracking();
      if (node._dbaCarouselTimer) {
        clearInterval(node._dbaCarouselTimer);
        node._dbaCarouselTimer = null;
      }
      try {
        if (dx > 0) advance(true);
        else retreat(true);
      } finally {
        restartTimer();
      }
    }

    /** Track move + axis lock. Does not advance — that happens on end. */
    function onSwipeMove(clientX, clientY, evt) {
      if (!swipeArmed || swipeX == null || swipeY == null) return false;
      swipeLastX = clientX;
      swipeLastY = clientY;
      var dx = swipeX - clientX;
      var dy = swipeY - clientY;
      var absX = Math.abs(dx);
      var absY = Math.abs(dy);
      if (swipeAxis == null) {
        if (absX < SWIPE_MIN && absY < SWIPE_MIN) return false;
        // Lock axis once — don't disarm on a slightly diagonal finger.
        swipeAxis = absX >= absY ? 'x' : 'y';
        if (swipeAxis === 'y') {
          resetSwipeTracking();
          return false;
        }
      }
      if (swipeAxis !== 'x') return false;
      if (evt && evt.cancelable) {
        try { evt.preventDefault(); } catch (e) {}
      }
      return true;
    }

    function onSwipeEnd(clientX, clientY) {
      if (!swipeArmed || swipeX == null) {
        resetSwipeTracking();
        return;
      }
      var endX = clientX != null ? clientX : swipeLastX;
      var dx = endX != null ? (swipeX - endX) : 0;
      var absX = Math.abs(dx);
      var horizontal = swipeAxis === 'x' || (swipeAxis == null && absX >= SWIPE_MIN);
      if (horizontal && absX >= SWIPE_MIN) {
        commitSwipe(dx);
        return;
      }
      resetSwipeTracking();
    }

    function bindSwipe() {
      if (node._dbaSwipeBound) return;
      node._dbaSwipeBound = true;

      var shell = node.closest && node.closest('.ad-shell');
      var ad = shell && shell.querySelector && shell.querySelector('a.ad');
      // Whole creative — Android often starts the gesture on logo/CTA, not .matches.
      var swipeRoot = shell || ad || node;

      function onTouchStart(e) {
        if (!e.touches || e.touches.length !== 1) return;
        var t = e.touches[0];
        onSwipeStart(t.clientX, t.clientY);
      }
      function onTouchMove(e) {
        if (!swipeArmed || !e.touches || !e.touches.length) return;
        var t = e.touches[0];
        onSwipeMove(t.clientX, t.clientY, e);
      }
      function onTouchEnd(e) {
        var t = e.changedTouches && e.changedTouches[0];
        onSwipeEnd(t ? t.clientX : swipeLastX, t ? t.clientY : swipeLastY);
      }
      function onTouchCancel(e) {
        // Android often cancels mid-fling — still advance if threshold met.
        var t = e.changedTouches && e.changedTouches[0];
        onSwipeEnd(t ? t.clientX : swipeLastX, t ? t.clientY : swipeLastY);
      }

      function onPointerDown(e) {
        // Touch is handled by touch* listeners (avoids double-advance on Chrome).
        if (e.pointerType === 'touch') return;
        if (e.isPrimary === false) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (!pointInShell(e.clientX, e.clientY)) return;
        swipePointerId = e.pointerId;
        onSwipeStart(e.clientX, e.clientY);
        try {
          if (swipeRoot.setPointerCapture) swipeRoot.setPointerCapture(e.pointerId);
        } catch (err) { /* some WebViews */ }
      }
      function onPointerMove(e) {
        if (e.pointerType === 'touch') return;
        if (swipePointerId == null || e.pointerId !== swipePointerId) return;
        onSwipeMove(e.clientX, e.clientY, e);
      }
      function onPointerUp(e) {
        if (e.pointerType === 'touch') return;
        if (swipePointerId == null || e.pointerId !== swipePointerId) return;
        try {
          if (swipeRoot.releasePointerCapture) swipeRoot.releasePointerCapture(e.pointerId);
        } catch (err) { /* ignore */ }
        onSwipeEnd(e.clientX, e.clientY);
      }
      function onPointerCancel(e) {
        if (e.pointerType === 'touch') return;
        if (swipePointerId == null || e.pointerId !== swipePointerId) return;
        onSwipeEnd(swipeLastX, swipeLastY);
      }
      function onClickCapture(e) {
        if (!swiped) return;
        swiped = false;
        e.preventDefault();
        e.stopPropagation();
      }

      if (ad) {
        ad.setAttribute('draggable', 'false');
        ad.style.webkitUserDrag = 'none';
      }
      if (shell) shell.setAttribute('data-dba-swipe', '1');

      var swipeOpts = { capture: true, passive: false };
      swipeRoot.addEventListener('touchstart', onTouchStart, swipeOpts);
      swipeRoot.addEventListener('touchmove', onTouchMove, swipeOpts);
      swipeRoot.addEventListener('touchend', onTouchEnd, swipeOpts);
      swipeRoot.addEventListener('touchcancel', onTouchCancel, swipeOpts);
      swipeRoot.addEventListener('pointerdown', onPointerDown, swipeOpts);
      swipeRoot.addEventListener('pointermove', onPointerMove, swipeOpts);
      swipeRoot.addEventListener('pointerup', onPointerUp, swipeOpts);
      swipeRoot.addEventListener('pointercancel', onPointerCancel, swipeOpts);
      if (ad) ad.addEventListener('click', onClickCapture, true);
      else swipeRoot.addEventListener('click', onClickCapture, true);

      node._dbaSwipeCleanup = function () {
        swipeRoot.removeEventListener('touchstart', onTouchStart, swipeOpts);
        swipeRoot.removeEventListener('touchmove', onTouchMove, swipeOpts);
        swipeRoot.removeEventListener('touchend', onTouchEnd, swipeOpts);
        swipeRoot.removeEventListener('touchcancel', onTouchCancel, swipeOpts);
        swipeRoot.removeEventListener('pointerdown', onPointerDown, swipeOpts);
        swipeRoot.removeEventListener('pointermove', onPointerMove, swipeOpts);
        swipeRoot.removeEventListener('pointerup', onPointerUp, swipeOpts);
        swipeRoot.removeEventListener('pointercancel', onPointerCancel, swipeOpts);
        if (ad) ad.removeEventListener('click', onClickCapture, true);
        else swipeRoot.removeEventListener('click', onClickCapture, true);
        if (shell) shell.removeAttribute('data-dba-swipe');
        node._dbaSwipeBound = false;
        resetSwipeTracking();
      };
    }

    node._dbaRelayout = function () {
      goTo(pos, false);
      scheduleAlign(node);
    };

    if (typeof ResizeObserver !== 'undefined') {
      node._dbaCarouselRo = new ResizeObserver(function () {
        goTo(pos, false);
        scheduleAlign(node);
      });
      node._dbaCarouselRo.observe(node);
      var shellEl = node.closest && node.closest('.ad-shell');
      var legalEl = shellEl && shellEl.querySelector('.legal');
      if (legalEl) node._dbaCarouselRo.observe(legalEl);
    }

    start(0);
    // Fonts / 2-line legal wrap can land after first paint (esp. Android).
    setTimeout(function () {
      syncBannerLegalClear(node);
      goTo(pos, false);
      scheduleAlign(node);
    }, 120);
  }

  // Banner only: dash on the card centre. Odds at a fixed offset from that
  // centre. Date pill stays left-aligned in the match column (CSS).
  function alignBannerOdds(card) {
    var homeBlock = card.querySelector('.dba-teamblock-home');
    var awayBlock = card.querySelector('.dba-teamblock-away');
    var homeName = card.querySelector('.dba-teamblock-home .dba-team-name');
    var awayName = card.querySelector('.dba-teamblock-away .dba-team-name');
    var teams = card.querySelector('.dba-teams');
    var x = card.querySelector('.dba-x');
    var oddsRow = card.querySelector('.dba-odds');
    var pill = card.querySelector('.dba-pill');
    if (!homeName || !awayName || !x || !oddsRow || !teams) return;
    var odds = oddsRow.querySelectorAll('.dba-odd');
    if (odds.length < 3) return;
    if (teams.offsetWidth < 1) return;

    var centerLocal = teams.offsetWidth / 2;
    var xGap = 3; // px between dash and each crest cluster
    x.style.left = centerLocal + 'px';
    var xW = x.offsetWidth || 8;
    if (homeBlock) {
      homeBlock.style.left = '0';
      homeBlock.style.right = Math.max(0, teams.offsetWidth - centerLocal + xW / 2 + xGap) + 'px';
    }
    if (awayBlock) {
      awayBlock.style.left = Math.max(0, centerLocal + xW / 2 + xGap) + 'px';
      awayBlock.style.right = '0';
    }

    var oddsRect = oddsRow.getBoundingClientRect();
    var teamsRect = teams.getBoundingClientRect();
    var scaleX = teamsRect.width / teams.offsetWidth || 1;
    var xRect = x.getBoundingClientRect();
    var xC = (xRect.left + xRect.width / 2 - oddsRect.left) / scaleX;
    var shell = card.closest('.ad-shell');
    var spread = (shell && shell.classList.contains('legal-band')) ? 24 : 34;
    if (pill) {
      pill.style.left = '0px';
      pill.style.transform = 'none';
    }
    odds[0].style.left = (xC - spread) + 'px';
    odds[1].style.left = xC + 'px';
    odds[2].style.left = (xC + spread) + 'px';
  }

  function interstitialDesignH(w) {
    return Math.round((w || 320) * 1.5);
  }

  function applyInterstitialCrestSizes(root, crestPx) {
    if (!root || crestPx < 1) return;
    var logos = root.querySelectorAll('.dba-team-logo');
    for (var i = 0; i < logos.length; i++) {
      logos[i].style.width = crestPx + 'px';
      logos[i].style.height = crestPx + 'px';
      logos[i].style.flex = '0 0 ' + crestPx + 'px';
      logos[i].style.maxWidth = crestPx + 'px';
      logos[i].style.maxHeight = crestPx + 'px';
    }
  }

  function applyInterstitialTypeScale(shell, cardH, w) {
    if (!shell || cardH < 1 || w < 1) return 0;
    /* `w` = true shell width (not design-scaled we) so names wrap correctly
       on 320-wide GAM slots; vertical sizes follow cardH which fills avail.
       Team names must read larger than odds (odds are bold — keep them ~20% smaller). */
    var team = Math.round(w * 0.048);
    team = Math.max(13, Math.min(team, Math.round(cardH * 0.135)));
    var crest = Math.round(w * 0.11);
    crest = Math.max(26, Math.min(crest, Math.round(cardH * 0.28)));
    // Match AdPreview interstitial: separate capsule height vs type size.
    var pillH = Math.max(16, Math.min(Math.round(w * 0.05), Math.round(cardH * 0.13)));
    var pillFont = Math.max(10, Math.min(Math.round(w * 0.03), Math.round(cardH * 0.085)));
    var pillPad = Math.round(pillH * 0.7);
    var odds = Math.round(w * 0.038);
    odds = Math.max(12, Math.min(odds, Math.round(cardH * 0.11)));
    var oddsText = Math.min(odds, team - 1);
    var pillGap = Math.max(4, Math.min(10, Math.round(cardH * 0.04)));
    var padTop = Math.max(6, Math.min(12, Math.round(cardH * 0.04)));
    shell.style.setProperty('--dba-int-team', team + 'px');
    shell.style.setProperty('--dba-int-crest', crest + 'px');
    shell.style.setProperty('--dba-int-pill-h', pillH + 'px');
    shell.style.setProperty('--dba-int-pill', pillFont + 'px');
    shell.style.setProperty('--dba-int-pill-pad', pillPad + 'px');
    shell.style.setProperty('--dba-int-odds', odds + 'px');
    shell.style.setProperty('--dba-int-odds-text', oddsText + 'px');
    shell.style.setProperty('--dba-int-pillgap', pillGap + 'px');
    shell.style.setProperty('--dba-int-pad-top', padTop + 'px');
    return crest;
  }

  function applyInterstitialCtaPlacement(ad) {
    if (!ad) return;
    var ctaZone = ad.querySelector('.cta-zone');
    if (ctaZone) ctaZone.style.marginTop = 'auto';

    var bottomSpacer = ad.querySelector('.dba-int-spacer');
    if (bottomSpacer) {
      bottomSpacer.style.display = 'none';
      bottomSpacer.style.flex = '0 0 0';
      bottomSpacer.style.height = '0';
    }
    var topSpacer = ad.querySelector('.dba-int-spacer-top');
    if (topSpacer) {
      topSpacer.style.display = 'none';
      topSpacer.style.flex = '0 0 0';
      topSpacer.style.height = '0';
    }
  }

  function applyInterstitialLogoLayout(shell, w, trueW) {
    if (!shell || w < 1) return;
    var ad = shell.querySelector('.ad');
    if (!ad) return;
    var logoWrap = ad.querySelector('.logo-wrap');
    var logo = ad.querySelector('.logo');
    // Size from TRUE shell width and hard-cap — designScale(we) used to push
    // wordmarks to ~500px while CDN masters are ~140–400px (pixelated Betsson).
    var base = (trueW && trueW > 0) ? trueW : w;
    var logoH = Math.max(28, Math.min(48, Math.round(base * 0.07)));
    var logoW = Math.min(200, Math.round(base * 0.48));
    if (logoWrap) {
      logoWrap.style.flex = '0 0 auto';
      logoWrap.style.minHeight = logoH + 'px';
      logoWrap.style.overflow = 'visible';
    }
    if (logo) {
      logo.style.width = logoW + 'px';
      logo.style.height = logoH + 'px';
      logo.style.maxWidth = logoW + 'px';
      logo.style.maxHeight = logoH + 'px';
      logo.style.flexShrink = '0';
      logo.style.backgroundSize = 'contain';
      logo.style.backgroundRepeat = 'no-repeat';
      logo.style.backgroundPosition = 'center';
    }
  }

  function applyLegalBandMetrics(shell, h) {
    if (!shell || !shell.classList.contains('legal-band')) return 0;
    var minLegal = Math.round(h * 0.10);
    shell.style.setProperty('--dba-shell-h', h + 'px');
    shell.style.setProperty('--dba-legal-h', minLegal + 'px');
    shell.style.setProperty('--dba-legal-font', Math.max(12, Math.round(h * 0.012)) + 'px');
    var legal = shell.querySelector('.legal');
    if (legal) {
      legal.style.minHeight = minLegal + 'px';
      legal.style.height = minLegal + 'px';
      legal.style.flex = '0 0 ' + minLegal + 'px';
    }
    return minLegal;
  }

  // Non-Brazil legal strip: shrink disclaimer so it fits beside the 18+ mark.
  // Banner = 1 line (50px slot); MPU/interstitial = up to 2 lines.
  function fitLegalStripText(shell) {
    if (!shell || !shell.classList.contains('legal-strip')) return;
    var text = shell.querySelector('.legal.legal-strip .text');
    if (!text) return;
    var isBanner = !!shell.querySelector('.matches[data-layout="banner"]');
    var cs = window.getComputedStyle(text);
    var base = parseFloat(cs.fontSize) || (isBanner ? 5 : 7);
    if (!(base > 0)) return;
    var min = Math.max(3.5, base * 0.55);
    var lineH = isBanner ? 1 : 1.15;
    var lines = isBanner ? 1 : 2;
    var size = base;
    if (isBanner) {
      text.style.whiteSpace = 'nowrap';
      text.style.display = 'block';
      text.style.webkitLineClamp = '1';
      text.style.overflow = 'hidden';
      text.style.textOverflow = 'ellipsis';
      // Defeat Android WebView min-font boost that clips descenders in the strip.
      text.style.webkitTextSizeAdjust = '100%';
      text.style.textSizeAdjust = '100%';
      text.style.fontSize = '10px';
      text.style.lineHeight = '12px';
      text.style.height = '12px';
      text.style.zoom = '0.5';
      text.style.maxHeight = '';
      return;
    }
    text.style.fontSize = size + 'px';
    text.style.maxHeight = (size * lineH * lines) + 'px';
    var guard = 40;
    while (guard-- > 0 && size > min) {
      var fitsH = text.scrollHeight <= size * lineH * lines + 0.5;
      var fitsW = isBanner
        ? (text.scrollWidth <= text.clientWidth + 0.5)
        : (text.scrollWidth <= text.clientWidth + 0.5);
      if (fitsH && fitsW) break;
      size -= 0.25;
      text.style.fontSize = size + 'px';
      text.style.maxHeight = (size * lineH * lines) + 'px';
    }
  }

  function measureSafeAreaTop() {
    try {
      var probe = document.createElement('div');
      probe.setAttribute('aria-hidden', 'true');
      probe.style.cssText = 'position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top,0px)';
      document.documentElement.appendChild(probe);
      var pt = parseFloat(window.getComputedStyle(probe).paddingTop) || 0;
      document.documentElement.removeChild(probe);
      return pt > 0 && isFinite(pt) ? pt : 0;
    } catch (e) {
      return 0;
    }
  }

  function applyShellMetrics() {
    var shell = document.querySelector('.ad-shell');
    if (!shell) return null;
    var w = shell.clientWidth || document.documentElement.clientWidth || 320;
    var h = shell.clientHeight || document.documentElement.clientHeight || Math.round(w * 1.5);
    if (w < 1) w = 320;
    if (h < 1) h = Math.round(w * 1.5);
    var matchesNode = document.querySelector('.matches');
    var interstitial = !!(matchesNode && matchesNode.getAttribute('data-layout') === 'interstitial');
    syncLayoutClass(shell, matchesNode);
    // Shared by logo translate + welcome pill margin (iOS/Android parity).
    shell.style.setProperty('--dba-logo-shift', (measureSafeAreaTop() + 14) + 'px');
    // Interstitial content (logo/cards/CTA) is designed for a 2:3 (w:h) box.
    // Real ad slots vary — some are much taller (e.g. 640x1280 = 1:2). Rather
    // than leaving that extra height as dead space below the cards, scale the
    // whole ad up as if it were authored at a wider "effective" width, so
    // logo/crests/text/CTA all grow together to fill more of the slot.
    // Clamped so extreme ratios don't run away (or shrink content) too far.
    var designScale = 1;
    if (interstitial) {
      var designH = w * 1.5;
      designScale = Math.max(0.85, Math.min(2.2, h / designH));
    }
    var we = w * designScale;
    var unit = interstitial ? (we * 0.0105) : (Math.min(w, h / 1.5) * 0.01);
    shell.style.fontSize = unit + 'px';
    var cardGapPx = Math.round(h * 0.045);
    var tightGapPx = Math.round(h * 0.034);
    shell.style.setProperty('--dba-card-gap', cardGapPx + 'px');
    shell.style.setProperty('--dba-card-gap-tight', tightGapPx + 'px');
    if (interstitial) applyInterstitialLogoLayout(shell, we, w);
    if (shell.classList.contains('legal-band')) {
      applyLegalBandMetrics(shell, h);
    }
    fitLegalStripText(shell);
    // After legal text settles (often 2 lines on Android), re-clear banner
    // slides so odds sit above the strip instead of under it.
    var banners = shell.querySelectorAll('.matches[data-layout="banner"]');
    for (var bi = 0; bi < banners.length; bi++) {
      syncBannerLegalClear(banners[bi]);
      if (typeof banners[bi]._dbaRelayout === 'function') {
        try { banners[bi]._dbaRelayout(); } catch (e) {}
      }
    }
    return {
      cardGapPx: cardGapPx, tightGapPx: tightGapPx,
      legalBand: shell.classList.contains('legal-band'),
      shellH: h, shellW: w, designScale: designScale,
    };
  }

  function applyInterstitialShellLayout(root) {
    var shell = root ? root.closest('.ad-shell') : document.querySelector('.ad-shell');
    if (!shell) return 0;
    var ad = shell.querySelector('.ad');
    var legalH = interstitialLegalHeight(shell);
    if (legalH > 0) shell.style.setProperty('--dba-legal-h', legalH + 'px');
    if (ad && shell.classList.contains('legal-band')) {
      var budget = Math.max(0, shell.clientHeight - legalH);
      ad.style.flex = '1 1 0';
      ad.style.minHeight = '0';
      ad.style.maxHeight = budget + 'px';
      ad.style.overflow = 'hidden';
      return budget;
    }
    return ad ? ad.clientHeight : shell.clientHeight;
  }

  /* Lock .matches to leftover space above CTA + below legal band. */
  function interstitialLegalHeight(shell) {
    if (!shell || !shell.classList.contains('legal-band')) return 0;
    var shellH = shell.clientHeight || 0;
    var minLegal = Math.round(shellH * 0.10);
    var legal = shell.querySelector('.legal');
    if (!legal) return minLegal;
    var h = legal.offsetHeight;
    if (h > 0) return Math.max(h, minLegal);
    try {
      var cs = window.getComputedStyle(legal);
      h = parseFloat(cs.height) || 0;
      if (h > 0) return Math.max(h, minLegal);
    } catch (e) { /* preview iframe */ }
    return minLegal;
  }

  function interstitialCtaBlockHeight(ad, legalBand) {
    if (!ad) return legalBand ? 96 : 72;
    var ctaZone = ad.querySelector('.cta-zone');
    var dots = ad.querySelector('.dba-dots[data-layout="interstitial"]');
    var cta = ad.querySelector('.cta');
    var h = ctaZone ? ctaZone.offsetHeight : 0;
    if (h < 24) {
      h = (dots ? dots.offsetHeight : 0) + (cta ? cta.offsetHeight : 0);
      try {
        var cs = ctaZone ? window.getComputedStyle(ctaZone) : null;
        if (cs) h += (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      } catch (e2) { /* preview iframe */ }
    }
    var floor = legalBand ? 96 : 72;
    return Math.max(h, cta ? cta.offsetHeight + 16 : floor, floor);
  }

  function applyInterstitialCardGaps(root) {
    if (root.getAttribute('data-layout') !== 'interstitial') return false;
    var metrics = applyShellMetrics();
    if (!metrics) return false;
    applyInterstitialShellLayout(root);

    var ad = root.closest('.ad');
    var shell = root.closest('.ad-shell');
    var legalH = interstitialLegalHeight(shell);
    var matchesH = root.clientHeight;
    var avail = matchesH;

    if (ad && shell) {
      var logo = ad.querySelector('.logo-wrap');
      var padY = 0;
      try {
        var cs = window.getComputedStyle(ad);
        padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      } catch (e) { /* preview iframe */ }
      var shellW = metrics.shellW || shell.clientWidth || 320;
      var shellH = metrics.shellH || shell.clientHeight || interstitialDesignH(shellW);
      var adBudget = Math.max(0, shellH - legalH);
      var ctaBlock = interstitialCtaBlockHeight(ad, shell.classList.contains('legal-band'));
      var logoH = logo ? logo.offsetHeight : 0;
      avail = Math.floor(adBudget - logoH - ctaBlock - padY - 4);
      applyInterstitialCtaPlacement(ad);
    }

    if (avail < 40) return false;

    var slides = root.querySelectorAll('.dba-slide');
    var appliedGap = 0;
    var shellW = metrics.shellW || (shell ? shell.clientWidth : 320);
    var crestPx = 0;
    var gapPx = 0;
    var cardH = 0;
    var n = 0;
    // Fill avail when short (320×480); CAP by width on tall shells so cards
    // don't become empty 300px boxes. Leftover is centered on the slide.
    // Skip welcome (slide 0) — it has 0 cards and used to zero gapPx for every slide.
    if (slides.length) {
      for (var si = 0; si < slides.length; si++) {
        if (slides[si].classList.contains('dba-slide-welcome')) continue;
        n = slides[si].querySelectorAll('.dba-card').length;
        if (n > 0) break;
      }
      gapPx = n > 1 ? Math.max(10, Math.min(
        Math.round(avail * 0.04),
        Math.round(shellW * 0.05)
      )) : 0;
      var maxCardH = Math.round(shellW * 0.38);
      cardH = Math.max(64, Math.min(
        maxCardH,
        Math.floor((avail - gapPx * Math.max(0, n - 1)) / Math.max(1, n))
      ));
      appliedGap = gapPx;
    }

    root.style.flex = '1 1 0';
    root.style.height = 'auto';
    root.style.maxHeight = 'none';
    root.style.minHeight = '0';
    root.style.margin = '0';

    /* True width for crest/names — wrap stays sane on 320-wide GAM. */
    if (n > 0) crestPx = applyInterstitialTypeScale(shell, cardH, shellW);

    if (shell && appliedGap) {
      shell.style.setProperty('--dba-card-gap', appliedGap + 'px');
      shell.style.setProperty('--dba-card-gap-tight', Math.max(8, Math.round(appliedGap * 0.75)) + 'px');
    }

    for (var s = 0; s < slides.length; s++) {
      var slide = slides[s];
      var cards = slide.querySelectorAll('.dba-card');
      var slideN = cards.length;
      if (slideN === 0) continue;

      // Keep card edges from touching the next/prev slide mid-swipe.
      var slidePadX = Math.max(8, Math.round(shellW * 0.025));
      var fitKey = avail + ':' + gapPx + ':' + slideN + ':' + cardH + ':' + slidePadX;
      if (slide.getAttribute('data-dba-fit') === fitKey) continue;

      // Drop legacy sep nodes — spacing is CSS gap on the slide.
      var oldSeps = slide.querySelectorAll('.dba-card-sep');
      for (var o = 0; o < oldSeps.length; o++) {
        if (oldSeps[o].parentNode) oldSeps[o].parentNode.removeChild(oldSeps[o]);
      }
      slide.style.justifyContent = 'center';
      slide.style.gap = gapPx > 0 ? (gapPx + 'px') : '';
      slide.style.paddingTop = Math.max(4, Math.round(shellW * 0.01)) + 'px';
      slide.style.paddingBottom = '0';
      slide.style.paddingLeft = slidePadX + 'px';
      slide.style.paddingRight = slidePadX + 'px';
      if (shell) shell.style.setProperty('--dba-int-slide-pad-x', slidePadX + 'px');

      for (var i = 0; i < cards.length; i++) {
        cards[i].style.flex = '0 0 ' + cardH + 'px';
        cards[i].style.height = cardH + 'px';
        cards[i].style.maxHeight = cardH + 'px';
        cards[i].style.minHeight = '0';
        cards[i].style.margin = '0';
      }
      slide.setAttribute('data-dba-fit', fitKey);
    }

    if (crestPx) applyInterstitialCrestSizes(root, crestPx);

    applyInterstitialShellLayout(root);
    return true;
  }

  function alignMatchLayout(root) {
    if (root.getAttribute('data-layout') === 'banner') {
      var cards = root.querySelectorAll('.dba-card');
      for (var i = 0; i < cards.length; i++) alignBannerOdds(cards[i]);
      return;
    }
    if (root.getAttribute('data-layout') === 'interstitial') applyInterstitialCardGaps(root);
  }

  function scheduleAlign(root) {
    alignMatchLayout(root);
    requestAnimationFrame(function () {
      if (root.getAttribute('data-layout') === 'interstitial') applyInterstitialCardGaps(root);
      else alignMatchLayout(root);
      requestAnimationFrame(function () {
        if (root.getAttribute('data-layout') === 'interstitial') applyInterstitialCardGaps(root);
        else alignMatchLayout(root);
        /* Dots mount into cta-zone and change its height — reflow once more. */
        setTimeout(function () {
          if (root.getAttribute('data-layout') === 'interstitial') applyInterstitialCardGaps(root);
        }, 50);
        setTimeout(function () {
          if (root.getAttribute('data-layout') === 'interstitial') applyInterstitialCardGaps(root);
        }, 200);
      });
    });
  }

  function parseCssAlpha(color) {
    if (!color) return null;
    var s = String(color).trim().toLowerCase();
    var m = s.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
    if (m) {
      return {
        r: +m[1], g: +m[2], b: +m[3],
        a: m[4] != null ? +m[4] : 1,
      };
    }
    if (s.charAt(0) === '#') {
      var h = s.slice(1);
      if (h.length === 3) h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
      if (h.length >= 6) {
        return {
          r: parseInt(h.slice(0, 2), 16),
          g: parseInt(h.slice(2, 4), 16),
          b: parseInt(h.slice(4, 6), 16),
          a: 1,
        };
      }
    }
    return null;
  }

  function isLightFill(color) {
    var c = parseCssAlpha(color);
    if (!c || c.a < 0.35) return false; /* mostly transparent — inherit shell text */
    var lum = (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255;
    return lum >= 0.55;
  }

  function applyPillTheme(node) {
    var bg = node.getAttribute('data-pill-bg');
    var fg = node.getAttribute('data-pill-fg');
    var oddsBoxBg = node.getAttribute('data-odds-box-bg');
    var oddsTextColor = node.getAttribute('data-odds-text-color');
    var cardBg = node.getAttribute('data-card-bg');
    node.style.setProperty('--dba-pill-bg', bg || 'transparent');
    if (fg) node.style.setProperty('--dba-pill-fg', fg);
    if (oddsBoxBg) node.style.setProperty('--dba-odds-box-bg', oddsBoxBg);
    if (oddsTextColor) node.style.setProperty('--dba-odds-text-color', oddsTextColor);
    if (cardBg) {
      node.style.setProperty('--dba-card-bg', cardBg);
      /* 85% white cards + white shell text = invisible names (live Betsson). */
      if (isLightFill(cardBg)) {
        node.style.setProperty('--dba-card-fg', '#0A0A0A');
        if (!oddsTextColor || isLightFill(oddsTextColor)) {
          node.style.setProperty('--dba-odds-text-color', '#0A0A0A');
        }
      } else {
        node.style.setProperty('--dba-card-fg', '#FFFFFF');
      }
    }
  }

  function render(node, data) {
    injectStyles();
    applyShellMetrics();
    applyPillTheme(node);
    var perSlide = parseInt(node.getAttribute('data-per-slide') || node.getAttribute('data-max') || '2', 10);
    if (!isFinite(perSlide) || perSlide <= 0) perSlide = 2;
    var intervalMs = parseInt(node.getAttribute('data-interval') || '3500', 10);
    var transitionMs = parseInt(node.getAttribute('data-transition') || '700', 10);

    var games = filterUpcoming(extractMatches(data));
    var welcome = buildWelcomeSlide(node);
    // No games and no welcome → nothing to paint.
    if (!games.length && !welcome) return;
    var layout = node.getAttribute('data-layout') || '';
    // MPU/banner: thin feeds drop to 1/slide so the carousel can rotate.
    // Interstitial must keep data-per-slide (3) — CMS preview always stacks
    // 3 cards; forcing 1/slide made live GAM look nothing like the preview.
    if (layout !== 'interstitial' && games.length >= 2 && Math.ceil(games.length / perSlide) < 2) {
      perSlide = 1;
    }
    var slides = buildSlides(games, perSlide, layout);
    // Welcome offer is always slide 0; match pages follow (CMS AdPreview parity).
    if (welcome) {
      slides.unshift(welcome);
      // Expand .ad-stack before the carousel measures heights.
      var shell = node.closest && node.closest('.ad-shell');
      if (shell) shell.classList.add('dba-has-welcome');
      syncWelcomeChrome(node, 0);
    }
    if (!slides.length) return;
    mountCarousel(node, slides, intervalMs, transitionMs);
    scheduleAlign(node);
  }
  window.DbaRenderMatches = render;
  window.DbaApplyShellMetrics = applyShellMetrics;

  if (!window.__dbaShellMetricsBound) {
    window.__dbaShellMetricsBound = true;
    window.addEventListener('resize', function () {
      applyShellMetrics();
      var nodes = document.querySelectorAll('.matches[data-layout="interstitial"]');
      for (var i = 0; i < nodes.length; i++) applyInterstitialCardGaps(nodes[i]);
    });
    if (typeof ResizeObserver !== 'undefined') {
      var ro = new ResizeObserver(function () {
        var nodes = document.querySelectorAll('.matches[data-layout="interstitial"]');
        for (var i = 0; i < nodes.length; i++) applyInterstitialCardGaps(nodes[i]);
      });
      function observeShell() {
        var shell = document.querySelector('.ad-shell');
        var ad = document.querySelector('.ad-shell .ad');
        var legal = document.querySelector('.ad-shell .legal');
        if (shell) ro.observe(shell);
        if (ad) ro.observe(ad);
        if (legal) ro.observe(legal);
      }
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', observeShell);
      else observeShell();
    }
  }

  // Optional base64 JSON blob baked into the creative for GAM preview /
  // offline fallback when the live feed cannot be fetched. Kickoffs are
  // freshened to "now + N days" so older baked snippets still pass the
  // upcoming filter and keep the carousel alive.
  function pad2(n) {
    n = String(n);
    return n.length < 2 ? '0' + n : n;
  }

  function freshenSampleDates(data) {
    if (!data || !Array.isArray(data.matches)) return data;
    var now = Date.now();
    for (var i = 0; i < data.matches.length; i++) {
      var kickoff = new Date(now + (i + 1) * 24 * 60 * 60 * 1000);
      kickoff.setHours(15 + (i % 3), 30, 0, 0);
      data.matches[i].ISOStartTime = kickoff.toISOString();
      data.matches[i].date = pad2(kickoff.getDate()) + '/' + pad2(kickoff.getMonth() + 1)
        + ' · ' + pad2(kickoff.getHours()) + ':' + pad2(kickoff.getMinutes());
    }
    return data;
  }

  function loadSample(node) {
    var b64 = node.getAttribute('data-sample-b64');
    if (!b64) return null;
    try {
      return freshenSampleDates(JSON.parse(atob(b64)));
    } catch (e) {
      if (window.console) console.warn('[dba-runtime] bad data-sample-b64');
      return null;
    }
  }

  // Strip unresolved GAM macros left in data-* attrs (preview / misconfigured line).
  function cleanTargetingValue(v) {
    if (v == null) return '';
    v = String(v).trim();
    if (!v) return '';
    if (/^\[%[\w]+%\]$/.test(v)) return '';
    if (/^%%PATTERN:[\w]+%%$/.test(v)) return '';
    return v;
  }

  // ExtraLinks store Scope per format: Banner→InList AS, MPU→TopList AS,
  // Interstitial→(none). App often sets Scope to placement labels
  // (GameCenter, News, …) or the wrong list for the format — either miss
  // makes LinksManager return FALLBACK_BOOKIE_LINK_14 (e.g. 365_03387682).
  function placementFromFeed(base) {
    try {
      var m = String(base || '').match(/[?&]placment=([^&]*)/i);
      return m ? decodeURIComponent(m[1]).toLowerCase() : '';
    } catch (e) {
      return '';
    }
  }

  function normalizeScope(v, placement) {
    var s = cleanTargetingValue(v);
    if (!s) return '';
    var lower = s.toLowerCase();
    var p = String(placement || '').toLowerCase();
    if (p === 'mpu') return lower === 'toplist as' ? s : '';
    if (p === 'banner') return lower === 'inlist as' ? s : '';
    // Interstitial ExtraLinks have no Scope — never forward.
    if (p === 'interstitial') return '';
    if (lower === 'inlist as' || lower === 'toplist as') return s;
    return '';
  }

  // Prefer creative var OS_Type when set; else app key-value User_OS (always
  // sent as Android/iOS on device). LinksManager lowercases platform.
  function resolveOs(node) {
    var os = cleanTargetingValue(node.getAttribute('data-os'));
    if (!os) os = cleanTargetingValue(node.getAttribute('data-user-os'));
    if (!os) return '';
    var lower = os.toLowerCase();
    if (lower === '1' || lower === 'android') return 'android';
    if (lower === '2' || lower === 'ios' || lower === 'iphone' || lower === 'ipad') return 'ios';
    return os;
  }

  /**
   * Build GetPayload URL for Bet365 payload-feed creatives.
   * Encodes each targeting value (legacy dba_service_url parity) so AttNw /
   * AttCmp with spaces/parens still match LinksManager ExtraLinks.
   */
  function resolveFeedUrl(node) {
    var base = node.getAttribute('data-feed') || '';
    if (!base) return '';
    if (node.getAttribute('data-payload-feed') !== '1') return base;

    function add(url, name, value, skipEmpty) {
      var v = value == null ? '' : String(value);
      if (skipEmpty && !v) return url;
      var sep = url.indexOf('?') >= 0 ? '&' : '?';
      return url + sep + name + '=' + encodeURIComponent(v);
    }

    var url = base;
    url = add(url, 'os', resolveOs(node));
    url = add(url, 'network', cleanTargetingValue(node.getAttribute('data-network')));
    url = add(url, 'campaign', cleanTargetingValue(node.getAttribute('data-campaign')));
    url = add(url, 'price', cleanTargetingValue(node.getAttribute('data-price')));
    // ExtraLinks Ordering is Popularity|Live — default Popularity when unset.
    var order = cleanTargetingValue(node.getAttribute('data-order')) || 'Popularity';
    url = add(url, 'top_order_logic', order);
    url = add(url, 'maturity', cleanTargetingValue(node.getAttribute('data-maturity')));
    url = add(url, 'scope', normalizeScope(node.getAttribute('data-scope'), placementFromFeed(base)), true);
    url = add(url, 'competitors', cleanTargetingValue(node.getAttribute('data-competitors')));
    return url;
  }
  window.DbaResolveFeedUrl = resolveFeedUrl;

  // Find the clickable .ad anchor that wraps this matches node.
  function findAdAnchor(node) {
    var n = node;
    while (n && n !== document.body) {
      if (n.tagName === 'A' && n.classList && n.classList.contains('ad')) return n;
      n = n.parentNode;
    }
    return null;
  }

  // --- $GUID for non-Bet365 static cta_url only ---
  // Exact legacy formula (BetanoUtils.generate_guid / creative_template.html):
  //   CryptoJS.MD5(advertisingId + Date.now().toString()).toString()
  // Seeded once per impression (see impressionGuid) and reused by both the
  // click URL and dba_ad_view. Bet365 payload-link is never rewritten.
  // MD5: blueimp-md5 2.19.0 (same digest as CryptoJS / Node crypto for UTF-8).
  var md5hex = (function () {
    var root = {};
    !function(n){"use strict";function d(n,t){var r=(65535&n)+(65535&t);return(n>>16)+(t>>16)+(r>>16)<<16|65535&r}function f(n,t,r,e,o,u){return d((u=d(d(t,n),d(e,u)))<<o|u>>>32-o,r)}function l(n,t,r,e,o,u,c){return f(t&r|~t&e,n,t,o,u,c)}function g(n,t,r,e,o,u,c){return f(t&e|r&~e,n,t,o,u,c)}function v(n,t,r,e,o,u,c){return f(t^r^e,n,t,o,u,c)}function m(n,t,r,e,o,u,c){return f(r^(t|~e),n,t,o,u,c)}function c(n,t){var r,e,o,u;n[t>>5]|=128<<t%32,n[14+(t+64>>>9<<4)]=t;for(var c=1732584193,f=-271733879,i=-1732584194,a=271733878,h=0;h<n.length;h+=16)c=l(r=c,e=f,o=i,u=a,n[h],7,-680876936),a=l(a,c,f,i,n[h+1],12,-389564586),i=l(i,a,c,f,n[h+2],17,606105819),f=l(f,i,a,c,n[h+3],22,-1044525330),c=l(c,f,i,a,n[h+4],7,-176418897),a=l(a,c,f,i,n[h+5],12,1200080426),i=l(i,a,c,f,n[h+6],17,-1473231341),f=l(f,i,a,c,n[h+7],22,-45705983),c=l(c,f,i,a,n[h+8],7,1770035416),a=l(a,c,f,i,n[h+9],12,-1958414417),i=l(i,a,c,f,n[h+10],17,-42063),f=l(f,i,a,c,n[h+11],22,-1990404162),c=l(c,f,i,a,n[h+12],7,1804603682),a=l(a,c,f,i,n[h+13],12,-40341101),i=l(i,a,c,f,n[h+14],17,-1502002290),c=g(c,f=l(f,i,a,c,n[h+15],22,1236535329),i,a,n[h+1],5,-165796510),a=g(a,c,f,i,n[h+6],9,-1069501632),i=g(i,a,c,f,n[h+11],14,643717713),f=g(f,i,a,c,n[h],20,-373897302),c=g(c,f,i,a,n[h+5],5,-701558691),a=g(a,c,f,i,n[h+10],9,38016083),i=g(i,a,c,f,n[h+15],14,-660478335),f=g(f,i,a,c,n[h+4],20,-405537848),c=g(c,f,i,a,n[h+9],5,568446438),a=g(a,c,f,i,n[h+14],9,-1019803690),i=g(i,a,c,f,n[h+3],14,-187363961),f=g(f,i,a,c,n[h+8],20,1163531501),c=g(c,f,i,a,n[h+13],5,-1444681467),a=g(a,c,f,i,n[h+2],9,-51403784),i=g(i,a,c,f,n[h+7],14,1735328473),c=v(c,f=g(f,i,a,c,n[h+12],20,-1926607734),i,a,n[h+5],4,-378558),a=v(a,c,f,i,n[h+8],11,-2022574463),i=v(i,a,c,f,n[h+11],16,1839030562),f=v(f,i,a,c,n[h+14],23,-35309556),c=v(c,f,i,a,n[h+1],4,-1530992060),a=v(a,c,f,i,n[h+4],11,1272893353),i=v(i,a,c,f,n[h+7],16,-155497632),f=v(f,i,a,c,n[h+10],23,-1094730640),c=v(c,f,i,a,n[h+13],4,681279174),a=v(a,c,f,i,n[h],11,-358537222),i=v(i,a,c,f,n[h+3],16,-722521979),f=v(f,i,a,c,n[h+6],23,76029189),c=v(c,f,i,a,n[h+9],4,-640364487),a=v(a,c,f,i,n[h+12],11,-421815835),i=v(i,a,c,f,n[h+15],16,530742520),c=m(c,f=v(f,i,a,c,n[h+2],23,-995338651),i,a,n[h],6,-198630844),a=m(a,c,f,i,n[h+7],10,1126891415),i=m(i,a,c,f,n[h+14],15,-1416354905),f=m(f,i,a,c,n[h+5],21,-57434055),c=m(c,f,i,a,n[h+12],6,1700485571),a=m(a,c,f,i,n[h+3],10,-1894986606),i=m(i,a,c,f,n[h+10],15,-1051523),f=m(f,i,a,c,n[h+1],21,-2054922799),c=m(c,f,i,a,n[h+8],6,1873313359),a=m(a,c,f,i,n[h+15],10,-30611744),i=m(i,a,c,f,n[h+6],15,-1560198380),f=m(f,i,a,c,n[h+13],21,1309151649),c=m(c,f,i,a,n[h+4],6,-145523070),a=m(a,c,f,i,n[h+11],10,-1120210379),i=m(i,a,c,f,n[h+2],15,718787259),f=m(f,i,a,c,n[h+9],21,-343485551),c=d(c,r),f=d(f,e),i=d(i,o),a=d(a,u);return[c,f,i,a]}function i(n){for(var t="",r=32*n.length,e=0;e<r;e+=8)t+=String.fromCharCode(n[e>>5]>>>e%32&255);return t}function a(n){var t=[];for(t[(n.length>>2)-1]=void 0,e=0;e<t.length;e+=1)t[e]=0;for(var r=8*n.length,e=0;e<r;e+=8)t[e>>5]|=(255&n.charCodeAt(e/8))<<e%32;return t}function e(n){for(var t,r="0123456789abcdef",e="",o=0;o<n.length;o+=1)t=n.charCodeAt(o),e+=r.charAt(t>>>4&15)+r.charAt(15&t);return e}function r(n){return unescape(encodeURIComponent(n))}function o(n){return i(c(a(n=r(n)),8*n.length))}function u(n,t){return function(n,t){var r,e=a(n),o=[],u=[];for(o[15]=u[15]=void 0,16<e.length&&(e=c(e,8*n.length)),r=0;r<16;r+=1)o[r]=909522486^e[r],u[r]=1549556828^e[r];return t=c(o.concat(a(t)),512+8*t.length),i(c(u.concat(t),640))}(r(n),r(t))}function t(n,t,r){return t?r?u(t,n):e(u(t,n)):r?o(n):e(o(n))}n.md5=t}(root);
    return function (s) { return root.md5(String(s == null ? '' : s)); };
  }());

  // Legacy: hash_str = adid + Date.now().toString(); return CryptoJS.MD5(hash_str).toString();
  function generateClickGuid(adid) {
    return md5hex(String(adid == null ? '' : adid) + Date.now().toString());
  }

  function replaceGuidInUrl(url, guid) {
    if (!url || guid == null) return url || '';
    return String(url).replace(/\$GUID/gi, guid);
  }

  /**
   * Non-Bet365 only: keep cta template with $GUID; fill it at click time with
   * the impression guid, so the click matches the dba_ad_view already sent.
   */
  function wireStaticCtaGuidClicks() {
    var ads = document.querySelectorAll('a.ad[data-cta-url], a.mpu-section[data-cta-url]');
    for (var i = 0; i < ads.length; i++) {
      (function (ad) {
        if (ad.getAttribute('data-payload-link') === '1') return;
        if (ad.__dbaGuidClickWired) return;

        var cta = ad.getAttribute('data-cta-url') || '';
        var href = ad.getAttribute('href') || '';
        if (cta.indexOf('$GUID') === -1 && cta.indexOf('$guid') === -1
            && href.indexOf('$GUID') === -1 && href.indexOf('$guid') === -1) {
          return;
        }

        // Preserve template; derive GAM click-tracker prefix once.
        var template = cta || href;
        var prefix = '';
        if (cta && href.indexOf(cta) !== -1) {
          prefix = href.substring(0, href.lastIndexOf(cta));
        }
        ad.setAttribute('data-cta-template', template);
        ad.setAttribute('data-click-prefix', prefix);
        ad.__dbaGuidClickWired = true;

        ad.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          var tpl = ad.getAttribute('data-cta-template') || '';
          // One guid per impression (not per click) so the affiliate click and
          // the dba_ad_view event carry the same value — legacy body.onload.
          var dest = replaceGuidInUrl(tpl, impressionGuid(ad));
          var tracker = ad.getAttribute('data-click-prefix') || '';
          window.open(tracker + dest, '_blank');
        });
      }(ads[i]));
    }
  }
  window.DbaWireStaticCtaGuidClicks = wireStaticCtaGuidClicks;
  // Back-compat alias (older call sites / docs).
  window.DbaApplyStaticCtaGuidPlaceholders = wireStaticCtaGuidClicks;

  // Payload-link creatives (Bet365 / legacy getClickURL case 14): store
  // Bookie.Link; click handler opens tracker + encodeURIComponent(link).
  // Static cta_url creatives keep baked href unless this is an older Bet365
  // snippet that still used data-cta-url (href rewrite below).
  function applyBookieLinkToPayloadSections(link) {
    if (!link) return;
    var ads = document.querySelectorAll(
      'a.ad[data-payload-link="1"], a.mpu-section[data-payload-link="1"]',
    );
    for (var i = 0; i < ads.length; i++) {
      ads[i].setAttribute('data-bookie-link', link);
    }
  }
  window.DbaApplyBookieLinkToPayloadSections = applyBookieLinkToPayloadSections;

  function applyBookieLinkFromPayload(node, data) {
    if (!data || !data.Bookie) return;
    var bookie = data.Bookie;
    var bmid = parseInt(bookie.ID, 10);
    var link = bookie.Link;
    if (!link) return;

    // 3BM / multi-section: stamp every payload-link anchor (not only the .ad wrapper).
    applyBookieLinkToPayloadSections(link);

    var ad = findAdAnchor(node);
    if (!ad) return;

    if (ad.getAttribute('data-payload-link') === '1') {
      ad.setAttribute('data-bookie-link', link);
      return;
    }

    // Legacy Bet365 snippets that still bake a static cta_url.
    if (bmid !== 14) return;
    ad.setAttribute('data-bookie-link', link);
    if (ad.getAttribute('data-cta-url') != null) {
      var fallback = ad.getAttribute('data-cta-url') || '';
      var href = ad.getAttribute('href') || '';
      var tracker = '';
      if (fallback && href.indexOf(fallback) !== -1) {
        tracker = href.substring(0, href.lastIndexOf(fallback));
      }
      ad.setAttribute('href', tracker ? (tracker + encodeURIComponent(link)) : link);
    }
  }

  function wirePayloadLinkClicks() {
    var ads = document.querySelectorAll(
      'a.ad[data-payload-link="1"], a.mpu-section[data-payload-link="1"]',
    );
    for (var i = 0; i < ads.length; i++) {
      (function (ad) {
        if (ad.__dbaPayloadClickWired) return;
        ad.__dbaPayloadClickWired = true;
        ad.addEventListener('click', function (e) {
          var link = ad.getAttribute('data-bookie-link');
          if (!link) return; // feed not ready yet — ignore / keep #
          e.preventDefault();
          e.stopPropagation();
          var tracker = ad.getAttribute('data-click-tracker') || '';
          window.open(tracker + encodeURIComponent(link), '_blank');
        });
      }(ads[i]));
    }
  }

  function onFeedPayload(node, data) {
    applyBookieLinkFromPayload(node, data);
    wirePayloadLinkClicks();
    // Bookie.Link is set now, so any event held back by biAwaitingBookieLink
    // can go out with a populated click_url.
    emitAdView();
  }
  window.DbaOnFeedPayload = onFeedPayload;
  window.DbaWirePayloadLinkClicks = wirePayloadLinkClicks;

  // --- BI: dba_ad_view -----------------------------------------------------
  // Field-for-field parity with the legacy 1X2 creative (betano-utils.js
  // create_event_object / send_event). The dimensions are baked onto the ad
  // anchor at export from the same values that build feed_url, so a creative
  // can no longer report a bookmaker it is not actually serving — the legacy
  // creative read bmid from a hand-set "Bookmaker" CreativeTemplate variable.
  // Never write GAM macro syntax in this file: the runtime is inlined into the
  // snippet, and GAM resolves the macro even inside a comment.
  var BI_SDK_URL = 'https://staticaws.365scores.com/BettingAds/1X2/V1/tools/kinesis/aws-sdk-2.756.0.min.js';
  var BI_STREAM = 'ads_events';
  var BI_REGION = 'us-east-1';
  var BI_IDENTITY_POOL = 'us-east-1:01115446-95f7-460b-9d7d-88ff0f3ead7a';
  var BI_TABLE = '365.public.fact_events_ads';
  // Legacy create_and_send_event samples Bet365 at 10% and sends the rest at
  // 100%. Same rate here, otherwise bmid 14 volumes jump 10x at cutover.
  var BI_SAMPLED_BMID = 14;
  var BI_SAMPLE_RATE = 0.1;
  // How long a payload-link creative waits for Bookie.Link before sending
  // without a click_url (see biAwaitingBookieLink).
  var BI_FEED_WAIT_MS = 3000;

  // hashed_device_id: the app packs it into 15 team key-values, each 3-letter
  // code standing for one character (legacy EncodingChars, verbatim).
  var BI_ENCODING_CHARS = {"MTA":"0","LEE":"1","ARS":"2","FLU":"3","TOT":"4","FOR":"5","LAK":"6","ROM":"7","BRU":"8","CRZ":"9","AVL":"A","BHA":"B","LAX":"C","DOR":"D","EVE":"E","FUL":"F","PHI":"G","HUL":"H","INT":"I","JUV":"J","OAK":"K","RMA":"L","MCI":"M","NEW":"N","OLY":"O","PNE":"P","REA":"Q","UTA":"R","BOU":"S","STS":"T","QPR":"U","TBL":"V","CHE":"W","LAG":"X","WOL":"Y","GSW":"Z","NYG":"0","NYJ":"1","CEA":"2","MIN":"3","AGO":"4","CHI":"5","GRE":"6","TBG":"7","STL":"8","SFN":"9","DET":"A","NEP":"B","JAX":"C","BUF":"D","GIL":"E","HOU":"F","CBJ":"G","GUA":"H","CLB":"I","IND":"J","KCX":"K","CHL":"L","MTL":"M","NSH":"N","NOT":"O","PIT":"P","LAR":"Q","RBL":"R","CRY":"S","VIT":"T","PHX":"U","VEG":"V","BKN":"W","DAL":"X","NYI":"Y","WAS":"Z","FCB":"0","WAT":"1","FLA":"2","MAD":"3","CSK":"4","GOI":"5","CHA":"6","SEV":"7","BAR":"8","PON":"9","SAO":"A","BOT":"B","RMF":"C","BOL":"D","BAH":"E","ESP":"F","LAC":"G","INL":"H","MIL":"I","LAL":"J","BVB":"K","MCT":"L","LYO":"M","OKC":"N","LEI":"O","VAL":"P","NAP":"Q","QUE":"R","SHU":"S","WBA":"T","USA":"U","WHU":"V","LFC":"W","FIO":"X","ORL":"Y","MEM":"Z","BRE":"0","ENG":"1","ACM":"2","CTH":"3","BAY":"4","NOP":"5","PAL":"6","SCP":"7","SJS":"8","RBB":"9","PSG":"A","ATM":"B","LYN":"C","TFC":"D","NIZ":"E","LEO":"F","AJA":"G","OLM":"H","SSC":"I","SHA":"J","FRK":"K","HAC":"L","MUN":"M","NAN":"N","SCF":"O","POR":"P","LOS":"Q","LIV":"R","BES":"S","FCN":"T","VIE":"U","VCF":"V","SOU":"W","TOR":"X","YOK":"Y","ZWO":"Z"};

  // Also strips bare percent-macro forms (advertising id) that
  // cleanTargetingValue keeps.
  function biClean(v) {
    v = cleanTargetingValue(v);
    return /^%%[\w:]+%%$/.test(v) ? '' : v;
  }

  function biDecodeUid(csv) {
    var out = '';
    var parts = String(csv || '').split(',');
    for (var i = 0; i < parts.length; i++) {
      var code = biClean(parts[i]);
      if (Object.prototype.hasOwnProperty.call(BI_ENCODING_CHARS, code)) {
        out += BI_ENCODING_CHARS[code];
      }
    }
    return out.toLowerCase();
  }

  /**
   * One guid per impression, shared by the view event and the click URL, so
   * views and clicks can be joined (legacy generated it once in body.onload).
   */
  function impressionGuid(ad) {
    // 3-bookie MPU: one guid for the whole impression, shared by all sections
    // (same model as the fluid MPU prototype / legacy body.onload).
    if (ad && ad.classList && ad.classList.contains('mpu-section')) {
      if (!window.__dbaThreeBmImpressionGuid) {
        window.__dbaThreeBmImpressionGuid = generateClickGuid(
          biClean(ad.getAttribute('data-adv-id'))
          || biClean(ad.getAttribute('data-bi-adv-id')),
        );
      }
      return window.__dbaThreeBmImpressionGuid;
    }
    if (!ad.__dbaImpressionGuid) {
      ad.__dbaImpressionGuid = generateClickGuid(biClean(ad.getAttribute('data-adv-id'))
        || biClean(ad.getAttribute('data-bi-adv-id')));
    }
    return ad.__dbaImpressionGuid;
  }

  function biClickUrl(ad) {
    if (ad.getAttribute('data-payload-link') === '1') {
      // Bookie.Link is only known once the feed resolves; empty until then.
      return biClean(ad.getAttribute('data-bookie-link'));
    }
    var tpl = ad.getAttribute('data-cta-template') || ad.getAttribute('data-cta-url') || '';
    return replaceGuidInUrl(tpl, impressionGuid(ad));
  }

  function biLoadSdk(cb) {
    if (window.AWS) { cb(); return; }
    if (window.__dbaBiSdkLoading) { window.__dbaBiSdkLoading.push(cb); return; }
    window.__dbaBiSdkLoading = [cb];
    var s = document.createElement('script');
    s.src = BI_SDK_URL;
    s.async = true;
    s.onload = function () {
      var queued = window.__dbaBiSdkLoading || [];
      window.__dbaBiSdkLoading = null;
      for (var i = 0; i < queued.length; i++) {
        try { queued[i](); } catch (e) { /* one bad send must not block others */ }
      }
    };
    s.onerror = function () { window.__dbaBiSdkLoading = null; };
    (document.head || document.body || document.documentElement).appendChild(s);
  }

  function biSend(params) {
    biLoadSdk(function () {
      var aws = window.AWS;
      if (!aws) return;
      if (!aws.config.region) {
        aws.config.update({
          region: BI_REGION,
          credentials: new aws.CognitoIdentityCredentials({ IdentityPoolId: BI_IDENTITY_POOL }),
        });
      }
      var event = { event_name: 'dba_ad_view', datekey: Date.now(), table: BI_TABLE };
      var values = {};
      for (var key in params) {
        if (!Object.prototype.hasOwnProperty.call(params, key)) continue;
        event[key] = params[key];
        values[key] = params[key];
      }
      event.event_values = values;
      try {
        new aws.Kinesis().putRecords({
          Records: [{ PartitionKey: String(params.guid), Data: JSON.stringify(event) }],
          StreamName: BI_STREAM,
        }, function (err) {
          if (err && window.console) console.warn('[dba-runtime] bi failed:', err.message);
        });
      } catch (e) {
        if (window.console) console.warn('[dba-runtime] bi failed:', e && e.message);
      }
    });
  }

  /**
   * Payload-link creatives (Bet365) have no baked cta_url — their click URL is
   * Bookie.Link, known only once the feed resolves. Legacy pulled the payload
   * in via a parser-inserted script, so it was already there when body.onload
   * fired the event; fetch() is async, so hold the event until the feed lands.
   */
  function biAwaitingBookieLink(ad) {
    return ad.getAttribute('data-payload-link') === '1'
      && !ad.getAttribute('data-bookie-link')
      && !window.__dbaBiWaitElapsed;
  }

  /** A dead feed must cost us the click URL, not the whole impression. */
  function scheduleBiWaitDeadline() {
    if (window.__dbaBiWaitScheduled) return;
    window.__dbaBiWaitScheduled = true;
    setTimeout(function () {
      window.__dbaBiWaitElapsed = true;
      emitAdView();
    }, BI_FEED_WAIT_MS);
  }

  /** Fires once per creative load — same trigger as legacy document.body.onload. */
  function emitAdView() {
    if (window.__DBA_DISABLE_BI) return;
    var ads = document.querySelectorAll('a.ad[data-bi="1"]');
    for (var i = 0; i < ads.length; i++) {
      (function (ad) {
        if (ad.__dbaAdViewSent) return;
        if (biAwaitingBookieLink(ad)) return;
        ad.__dbaAdViewSent = true;

        var bmid = parseInt(ad.getAttribute('data-bi-bmid'), 10);
        if (!isFinite(bmid)) return;
        if (bmid === BI_SAMPLED_BMID && Math.random() > BI_SAMPLE_RATE) return;

        biSend({
          bmid: bmid,
          adid: biClean(ad.getAttribute('data-bi-adv-id')),
          country: parseInt(ad.getAttribute('data-bi-country'), 10),
          language: parseInt(ad.getAttribute('data-bi-lang'), 10),
          att_nw: biClean(ad.getAttribute('data-bi-network')),
          att_cmp: biClean(ad.getAttribute('data-bi-campaign')),
          format: biClean(ad.getAttribute('data-bi-format')),
          user_maturity_wk: biClean(ad.getAttribute('data-bi-maturity')),
          offer: biClean(ad.getAttribute('data-bi-offer')),
          price: biClean(ad.getAttribute('data-bi-price')),
          scope: biClean(ad.getAttribute('data-bi-scope')),
          ordering: biClean(ad.getAttribute('data-bi-ordering')),
          os_type: biClean(ad.getAttribute('data-bi-os')),
          hashed_device_id: biDecodeUid(ad.getAttribute('data-bi-uid')),
          guid: impressionGuid(ad),
          click_url: biClickUrl(ad),
        });
      }(ads[i]));
    }
  }
  window.DbaEmitAdView = emitAdView;

  /**
   * 3-bookie MPU: no match cards. Wire $GUID + payload-link clicks; if the
   * root has a GetPayload feed (Bet365 section present), fetch Bookie.Link only.
   */
  function autoRenderThreeBm() {
    var root = document.querySelector('.three-bm-mpu');
    if (!root) return false;

    wireStaticCtaGuidClicks();
    wirePayloadLinkClicks();

    var feed = resolveFeedUrl(root);
    if (!feed) return true;

    fetch(feed, { credentials: 'omit' })
      .then(function (r) {
        if (!r.ok) return null;
        return r.text().then(function (t) {
          if (!t || String(t).trim() === 'No Games') {
            // Still try JSON parse — some responses may omit games but include Bookie.
            try { return JSON.parse(t); } catch (e) { return null; }
          }
          try { return JSON.parse(t); } catch (e) { return null; }
        });
      })
      .then(function (data) {
        if (!data || !data.Bookie || !data.Bookie.Link) return;
        applyBookieLinkToPayloadSections(data.Bookie.Link);
        wirePayloadLinkClicks();
      })
      .catch(function (err) {
        if (window.console) console.warn('[dba-runtime] 3bm feed failed:', err && err.message);
      });
    return true;
  }
  window.DbaAutoRenderThreeBm = autoRenderThreeBm;

  function autoRender() {
    if (autoRenderThreeBm()) {
      // 3BM has no standard .ad BI shell; skip emitAdView match-card path.
      return;
    }
    emitAdView();
    scheduleBiWaitDeadline();
    wireStaticCtaGuidClicks();
    if (window.__DBA_SKIP_AUTORENDER) {
      wirePayloadLinkClicks();
      return;
    }
    var nodes = document.querySelectorAll(ROOT_SEL);
    if (!nodes.length) {
      wirePayloadLinkClicks();
      return;
    }
    for (var i = 0; i < nodes.length; i++) {
      (function (node) {
        var sample = loadSample(node);
        if (sample) {
          render(node, sample);
          onFeedPayload(node, sample);
        }

        var feed = resolveFeedUrl(node);
        if (!feed) return;
        fetch(feed, { credentials: 'omit' })
          .then(function (r) {
            if (!r.ok) return null;
            return r.text().then(function (t) {
              if (!t || String(t).trim() === 'No Games') return null;
              try { return JSON.parse(t); } catch (e) { return null; }
            });
          })
          .then(function (data) {
            if (!data) return;
            onFeedPayload(node, data);
            if (filterUpcoming(extractMatches(data)).length) render(node, data);
          })
          .catch(function (err) {
            if (window.console) console.warn('[dba-runtime] feed failed:', err && err.message);
            if (!sample && loadSample(node)) render(node, loadSample(node));
          });
      }(nodes[i]));
    }
    wirePayloadLinkClicks();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoRender);
  } else {
    autoRender();
  }
}());
