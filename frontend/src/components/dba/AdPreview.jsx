import React, { useLayoutEffect, useRef, useState } from 'react';
import { Box } from '@mui/material';
import { LogoThumb } from './DbaPrimitives';
import { bgCss, invertText, SIZE_DIMS, MPU_LAYOUT, resolveLogoUrl, competitorLogoUrl, BRAZIL_LEGAL_FALLBACK_TEXT, LEGAL_BAND_BG_DEFAULT, resolveDatePillBg, resolveDatePillFg, resolveOddsBoxBg, resolveOddsTextColor, resolveCardBg, resolveCardFg, isInterstitialSize } from './dbaUtils';
import { DBA_SAMPLE_MATCHES } from '../../data/dbaData';

// Constants for team-name fitting in MatchRow.
const MIN_RATIO = 0.5;
const MIN_FONT_PX = 8;
const ODD_OUTCOME_LABELS = ['1', 'X', '2'];
const ODD_LABEL_COLOR = '#FFC107';
const TEAM_VS = '–';

/** Date/time pill chrome — text geometrically centred in the capsule. */
function datePillSx({ height, fontSize, px, bgcolor, color }) {
  return {
    height,
    boxSizing: 'border-box',
    borderRadius: 999,
    bgcolor,
    color,
    px: `${px}px`,
    py: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize,
    fontWeight: 600,
    letterSpacing: '0.02em',
    whiteSpace: 'nowrap',
    lineHeight: 1,
    // Kill inherited line-box quirks from the ad root font.
    '& > span': {
      display: 'block',
      lineHeight: 1,
      // Tiny optical nudge — 365 Sans digits sit slightly high in the em-box.
      transform: 'translateY(0.5px)',
    },
  };
}

// =============================================================================
// BANNER (320×50) — edit sizes here
// `default` = normal markets · `brazil` = SPA/MF legal band on
// =============================================================================
const BANNER = {
  default: {
    logoSize: 48,
    topPad: 1.5,         // px from ad top edge to date pill
    contentGap: 0,       // px between content row and legal strip (0 = no band)
    sidePad: 8,
    colGap: 8,
    // CTA ~20% smaller than the previous 30×10 treatment.
    ctaH: 24,
    ctaFont: 8,
    ctaPx: 6,
    // Match column sized above a single-line legal strip (~12px).
    match: {
      pillH: 8, pillFont: 6, pillPx: 5,
      teamFont: 7, crest: 20, teamGap: 3,
      oddsFont: 6.5, oddsH: 7.5, oddDot: 2,
      oddsWeight: 600,
      // 1 / 2 sit this many px left/right of the ad centre (not on the crests).
      oddsSpread: 34,
      // Tight gap so names sit higher under the pill
      rowGap: 0.5,
      wrapTeamNames: true,
    },
    // Welcome-offer slide
    welcome: { headFont: 11, subFont: 7.5, ctaFont: 8 },
    // Non-Brazil corner legal strip
    legal: { fontSize: 5, badgeSize: 9, logoH: 6 },
  },
  brazil: {
    logoSize: 52,
    topPad: 1.5,
    contentGap: 4,       // px between odds and Brazil legal band
    lift: 4,             // shift logo · CTA up by this many px (match column stays pinned)
    sidePad: 6,
    colGap: 5,
    ctaH: 16,
    ctaFont: 6.5,
    ctaPx: 5,
    match: {
      pillH: 7, pillFont: 5, pillPx: 2.5,
      teamFont: 6, crest: 17, teamGap: 2,
      oddsFont: 5.5, oddsH: 6.5, oddDot: 2,
      oddsWeight: 600,
      oddsSpread: 24,
      rowGap: 0.5,
      wrapTeamNames: true,
    },
    welcome: { headFont: 8, subFont: 5.5, ctaFont: 6.5 },
    // Brazil full-width legal band
    legal: { fontSize: 4.5, badgeSize: 9 },
  },
};

/** Non-Brazil legal strip copy — shrinks to fit. Banner = 1 line; others = up to 2. */
function FitLegalStripText({ text, baseFont, minFont = 4.5, align = 'right', lines = 2, sx }) {
  const ref = useRef(null);
  const maxLines = Math.max(1, lines);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !text) return undefined;
    // Banner 1-line: paint at 10px + zoom 0.5 so Android min-font cannot clip glyphs.
    if (maxLines === 1) {
      el.style.webkitTextSizeAdjust = '100%';
      el.style.textSizeAdjust = '100%';
      el.style.fontSize = '10px';
      el.style.lineHeight = '12px';
      el.style.height = '12px';
      el.style.zoom = '0.5';
      el.style.maxHeight = '';
      return undefined;
    }
    const lineH = 1.15;
    let size = baseFont;
    el.style.fontSize = `${size}px`;
    el.style.maxHeight = `${size * lineH * maxLines}px`;
    while (size > minFont && (el.scrollHeight > size * lineH * maxLines + 0.5 || el.scrollWidth > el.clientWidth + 0.5)) {
      size -= 0.25;
      el.style.fontSize = `${size}px`;
      el.style.maxHeight = `${size * lineH * maxLines}px`;
    }
    return undefined;
  }, [text, baseFont, minFont, maxLines]);
  const single = maxLines === 1;
  return (
    <Box
      ref={ref}
      component="span"
      sx={{
        flex: '1 1 auto',
        minWidth: 0,
        textAlign: align,
        fontSize: baseFont,
        lineHeight: single ? 1 : 1.15,
        display: single ? 'block' : '-webkit-box',
        WebkitBoxOrient: single ? undefined : 'vertical',
        WebkitLineClamp: single ? undefined : maxLines,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: single ? 'nowrap' : 'normal',
        overflowWrap: single ? 'normal' : 'anywhere',
        wordBreak: single ? 'normal' : 'normal',
        ...sx,
      }}
    >
      {text}
    </Box>
  );
}

// 18+ age-restriction badge. The DBA repo doesn't ship a dedicated 18+ asset
// (production uses plain text), so we render it as a styled badge in pure CSS:
// a dark circle with bold "18+" inside. Sized by `size` (px diameter); colors
// optional and default to a high-contrast black/white pairing that reads at
// any ad-format size.
function Age18PlusBadge({ size = 15, bg = '#0A0A0A', color = '#FFFFFF' }) {
  return (
    <Box sx={{
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: size,
      height: size,
      borderRadius: '50%',
      bgcolor: bg,
      color,
      // 0.5 of diameter reads cleanly down to ~10px and stays readable up to ~30px.
      fontSize: size * 0.5,
      fontWeight: 800,
      lineHeight: 1,
      letterSpacing: '-0.06em',
      flexShrink: 0,
      // Tiny extra right-padding inside the circle so the "+" doesn't kiss the edge.
      paddingLeft: '0.5px',
    }}>18+</Box>
  );
}

// Banner middle section: date pill + team row + odds row. The dash and date
// pill snap to the on-screen ad centre; 1 / X / 2 sit at a fixed offset from
// that same centre (they do not follow crests or name widths).
function BannerMatchSection({ match, config, dense = false, alignKey = 0 }) {
  // Sizes come from BANNER.default.match / BANNER.brazil.match — edit there.
  const s = dense ? BANNER.brazil.match : BANNER.default.match;
  const rootRef      = useRef(null);
  const teamRowRef   = useRef(null);
  const homeBlockRef = useRef(null);
  const awayBlockRef = useRef(null);
  const homeNameRef  = useRef(null);
  const homeCrestRef = useRef(null);
  const xRef         = useRef(null);
  const awayNameRef  = useRef(null);
  const awayCrestRef = useRef(null);
  const pillRef      = useRef(null);
  const oddsRowRef   = useRef(null);
  const homeOddRef   = useRef(null);
  const tieOddRef    = useRef(null);
  const awayOddRef   = useRef(null);

  useLayoutEffect(() => {
    const place = () => {
      const root = rootRef.current;
      const row = teamRowRef.current;
      const homeBlock = homeBlockRef.current;
      const awayBlock = awayBlockRef.current;
      const hn = homeNameRef.current;
      const x = xRef.current;
      const an = awayNameRef.current;
      const pill = pillRef.current;
      const oddsRow = oddsRowRef.current;
      const ho = homeOddRef.current;
      const to = tieOddRef.current;
      const ao = awayOddRef.current;
      if (!root || !row || !homeBlock || !awayBlock || !hn || !x || !an || !pill || !oddsRow || !ho || !to || !ao) return;

      const ad = root.closest('[data-dba-banner]');
      const adRect = (ad || root).getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      if (rowRect.width < 1) return;

      // Default: centre X in this slide. Only snap to the banner midline when
      // this slide is the one on screen — otherwise off-screen slides park
      // their absolute X/odds on the visible midline and bleed into the view.
      let centerLocal = row.offsetWidth / 2;
      if (ad) {
        const rowMid = rowRect.left + rowRect.width / 2;
        const adMid = adRect.left + adRect.width / 2;
        if (Math.abs(rowMid - adMid) < rowRect.width * 0.4) {
          centerLocal = (adMid - rowRect.left) / rowRect.width * row.offsetWidth;
        }
      }
      const xGap = 3; // px between dash and each crest cluster

      x.style.left = `${centerLocal}px`;
      const xW = x.offsetWidth || 8;
      homeBlock.style.right = `${Math.max(0, row.offsetWidth - centerLocal + xW / 2 + xGap)}px`;
      awayBlock.style.left = `${Math.max(0, centerLocal + xW / 2 + xGap)}px`;

      // Pill / odds: getBoundingClientRect so absolute team blocks don't break
      // offsetLeft coordinate sharing.
      const oddsBox = oddsRow.getBoundingClientRect();
      const scaleX = rowRect.width / row.offsetWidth;
      const xRect = x.getBoundingClientRect();
      const drawC = (xRect.left + xRect.width / 2 - oddsBox.left) / scaleX;
      const spread = s.oddsSpread;
      // Date pill stays left-aligned in the match column.
      pill.style.left = '0px';
      pill.style.transform = 'none';
      ho.style.left = `${drawC - spread}px`;
      to.style.left = `${drawC}px`;
      ao.style.left = `${drawC + spread}px`;
    };
    place();
    const target = teamRowRef.current;
    const ad = rootRef.current?.closest('[data-dba-banner]');
    if (!target) return undefined;
    const ro = new ResizeObserver(place);
    ro.observe(target);
    if (ad) ro.observe(ad);
    return () => ro.disconnect();
  }, [match.home.name, match.away.name, dense, match.date, alignKey]);

  const oddLabelSx = {
    fontSize: s.oddsFont * 0.8,
    fontWeight: 600,
    color: ODD_LABEL_COLOR,
    lineHeight: 1,
  };

  const wrapNames = !!s.wrapTeamNames;
  const nameSx = wrapNames
    ? {
        display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2,
        maxWidth: '100%', minWidth: 0, lineHeight: 1.05,
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'normal',
        overflowWrap: 'break-word', wordBreak: 'normal',
      }
    : {
        display: 'inline-block', maxWidth: '100%',
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      };
  const teamRowH = wrapNames
    ? Math.max(s.crest, Math.ceil(s.teamFont * 1.05 * 2))
    : Math.max(s.crest, s.teamFont);

  return (
    <Box ref={rootRef} sx={{
      height: '100%',
      width: '100%',
      display: 'flex', flexDirection: 'column',
      justifyContent: 'flex-start',
      alignItems: 'stretch',
      gap: `${s.rowGap}px`,
      minWidth: 0,
      minHeight: 0,
      boxSizing: 'border-box',
    }}>
      {/* Date pill — left edge of the match column. */}
      <Box sx={{ position: 'relative', height: s.pillH, flexShrink: 0 }}>
        <Box ref={pillRef} sx={{
          position: 'absolute', top: 0, left: 0, transform: 'none',
          flexShrink: 0,
          ...datePillSx({
            height: s.pillH,
            fontSize: s.pillFont,
            px: s.pillPx,
            bgcolor: resolveDatePillBg(config),
            color: resolveDatePillFg(config),
          }),
        }}><Box component="span">{match.date}</Box></Box>
      </Box>

      {/* Team row — dash on the banner centre line; crests sit inward
          toward the dash (name · crest – crest · name). Long names wrap
          to 2 lines when wrapTeamNames is on. */}
      <Box ref={teamRowRef} sx={{
        position: 'relative',
        width: '100%', minWidth: 0,
        height: teamRowH,
        fontSize: s.teamFont, fontWeight: 600, lineHeight: 1,
        flexShrink: 0,
      }}>
        <Box ref={homeBlockRef} sx={{
          position: 'absolute', left: 0, top: 0, bottom: 0, right: '50%',
          display: 'flex', alignItems: 'center', justifyContent: 'flex-end',
          minWidth: 0, overflow: 'hidden',
          boxSizing: 'border-box',
        }}>
          <Box sx={{
            display: 'flex', alignItems: 'center', gap: `${s.teamGap}px`,
            maxWidth: '100%', minWidth: 0,
          }}>
            <Box sx={{ minWidth: 0, overflow: 'hidden', display: 'flex', alignItems: 'center' }}>
              <Box ref={homeNameRef} component="span" sx={nameSx}>{match.home.name}</Box>
            </Box>
            <Box ref={homeCrestRef} sx={{ flexShrink: 0 }}><TeamCrest team={match.home} size={s.crest} /></Box>
          </Box>
        </Box>
        <Box ref={xRef} component="span" sx={{
          position: 'absolute', left: '50%', top: '50%',
          transform: 'translate(-50%, -50%)',
          opacity: 0.6, fontWeight: 700, flexShrink: 0, lineHeight: 1,
          zIndex: 1,
        }}>{TEAM_VS}</Box>
        <Box ref={awayBlockRef} sx={{
          position: 'absolute', right: 0, top: 0, bottom: 0, left: '50%',
          display: 'flex', alignItems: 'center', justifyContent: 'flex-start',
          minWidth: 0, overflow: 'hidden',
          boxSizing: 'border-box',
        }}>
          <Box sx={{
            display: 'flex', alignItems: 'center', gap: `${s.teamGap}px`,
            maxWidth: '100%', minWidth: 0,
          }}>
            <Box ref={awayCrestRef} sx={{ flexShrink: 0 }}><TeamCrest team={match.away} size={s.crest} /></Box>
            <Box sx={{ minWidth: 0, overflow: 'hidden', display: 'flex', alignItems: 'center' }}>
              <Box ref={awayNameRef} component="span" sx={nameSx}>{match.away.name}</Box>
            </Box>
          </Box>
        </Box>
      </Box>

      {/* Odds row — 1 / X / 2 sit at a fixed offset from the ad centre. */}
      <Box ref={oddsRowRef} sx={{
        position: 'relative',
        height: s.oddsH,
        fontSize: s.oddsFont, fontWeight: s.oddsWeight || 600, lineHeight: 1,
        flexShrink: 0,
      }}>
        <Box ref={homeOddRef} sx={{ position: 'absolute', top: 0, transform: 'translateX(-50%)', display: 'inline-flex', alignItems: 'center', gap: '1.5px', whiteSpace: 'nowrap', lineHeight: 1 }}>
          <Box component="span" sx={oddLabelSx}>{ODD_OUTCOME_LABELS[0]}</Box>
          <Box component="span">{match.odds[0]}</Box>
        </Box>
        <Box ref={tieOddRef} sx={{ position: 'absolute', top: 0, transform: 'translateX(-50%)', display: 'inline-flex', alignItems: 'center', gap: '1.5px', whiteSpace: 'nowrap', lineHeight: 1 }}>
          <Box component="span" sx={oddLabelSx}>{ODD_OUTCOME_LABELS[1]}</Box>
          <Box component="span">{match.odds[1]}</Box>
        </Box>
        <Box ref={awayOddRef} sx={{ position: 'absolute', top: 0, transform: 'translateX(-50%)', display: 'inline-flex', alignItems: 'center', gap: '1.5px', whiteSpace: 'nowrap', lineHeight: 1 }}>
          <Box component="span" sx={oddLabelSx}>{ODD_OUTCOME_LABELS[2]}</Box>
          <Box component="span">{match.odds[2]}</Box>
        </Box>
      </Box>
    </Box>
  );
}

// Render the real team crest from Cloudinary when an id is supplied. The
// colored circle stays as a graceful fallback: shown until the image loads,
// and permanently when the image 404s or `team.id` is missing.
// `flat` — interstitial: no circular halo / drop-shadow behind the crest.
function TeamCrest({ team, size, flat = false }) {
  const logoUrl = team?.id != null ? competitorLogoUrl(team.id) : null;
  const [imageOk, setImageOk] = useState(!!logoUrl);

  const initialsCircle = (
    <Box sx={{
      width: size, height: size, borderRadius: flat ? 0 : '50%',
      bgcolor: flat ? 'transparent' : team.bg, color: team.fg,
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      fontSize: Math.max(7, size * 0.36), fontWeight: 800,
      letterSpacing: '-0.02em', flexShrink: 0,
      border: (!flat && team.bg === '#FFFFFF') ? '1px solid rgba(0,0,0,0.15)' : 'none',
      boxShadow: flat ? 'none' : '0 1px 2px rgba(0,0,0,0.18)',
    }}>{team.short}</Box>
  );

  if (!logoUrl || !imageOk) return initialsCircle;

  return (
    <Box
      component="img"
      src={logoUrl}
      alt={team.name || ''}
      onError={() => setImageOk(false)}
      sx={{
        width: size, height: size,
        objectFit: 'contain', flexShrink: 0,
        filter: flat ? 'none' : 'drop-shadow(0 1px 2px rgba(0,0,0,0.25))',
      }}
    />
  );
}

export function CarouselDots({ count, active, color, dotSize = 5 }) {
  return (
    <Box sx={{ display: 'flex', gap: `${dotSize + 2}px`, justifyContent: 'center', alignItems: 'center' }}>
      {Array.from({ length: count }).map((_, i) => (
        <Box key={i} component="span" sx={{
          width: i === active ? dotSize * 2.4 : dotSize,
          height: dotSize, borderRadius: 999,
          bgcolor: color, opacity: i === active ? 1 : 0.35,
          transition: 'width 0.3s, opacity 0.3s',
        }} />
      ))}
    </Box>
  );
}

/** Measure how small a home/away pair must go to fit both names in their slots. */
function neededTeamFont(homeEl, awayEl, base) {
  if (!homeEl?.parentElement || !awayEl?.parentElement) return base;
  const floor = Math.max(MIN_FONT_PX, base * MIN_RATIO);
  homeEl.style.fontSize = `${base}px`;
  awayEl.style.fontSize = `${base}px`;
  const homeRatio = homeEl.scrollWidth / homeEl.parentElement.clientWidth;
  const awayRatio = awayEl.scrollWidth / awayEl.parentElement.clientWidth;
  const maxRatio = Math.max(homeRatio, awayRatio);
  return maxRatio > 1.005 ? Math.max(floor, base / maxRatio) : base;
}

function MatchRow({ match, config, d, syncFonts = false, fillHeight = false, outerSx }) {
  // Pair-coordinated font fitting. Home and away render at the SAME size: we
  // measure both at the base size, then shrink both to the size that lets the
  // longer-rendered one fit. Matches the reference where both names visibly
  // share a height, even when one is short ("Brasil") and the other long
  // ("Chapecoense").
  //
  // When syncFonts is true, skip per-card shrinking so every card keeps the
  // designed teamFont (long names ellipsize instead of looking smaller).
  //
  // Odds use a flex row that mirrors the team row (crest column padding +
  // centre X gap) so 1 / X / 2 stay equidistant from the middle without JS.
  const homeRef = React.useRef(null);
  const awayRef = React.useRef(null);

  useLayoutEffect(() => {
    if (syncFonts) return undefined;
    const home = homeRef.current;
    const away = awayRef.current;
    if (!home || !away) return undefined;
    const base = d.teamFont;

    const fit = () => {
      const next = neededTeamFont(home, away, base);
      home.style.fontSize = `${next}px`;
      away.style.fontSize = `${next}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(home.parentElement);
    ro.observe(away.parentElement);
    return () => ro.disconnect();
  }, [match.home.name, match.away.name, d.teamFont, syncFonts]);

  const wrapNames = !!d.wrapNames;
  // MPU: wrap long names onto 2 lines at a smaller font. Interstitial uses
  // wrapNames for its own card chrome / VS layout (no name row).
  const wrapTeamNames = !!d.wrapTeamNames || wrapNames;
  // Interstitial shows a stylized "VS" (smaller, heavier); MPU keeps the plain dash.
  const vsText = wrapNames ? 'VS' : TEAM_VS;
  const nameCrestGap = d.teamsGap;
  const xSideGap = d.xSideGap ?? Math.round(nameCrestGap * 2);
  // Push 1 / 2 toward the inward crests (crest + gap from the dash).
  const oddsInset = nameCrestGap + d.crest;
  const slotSx = (align) => ({
    flex: wrapTeamNames ? '1 1 auto' : '0 1 auto', minWidth: 0,
    textAlign: align,
    display: 'flex', alignItems: 'center',
    justifyContent: align === 'right' ? 'flex-end' : 'flex-start',
    // Cap name-slot height so 2-line wrap cannot shove odds out of the card.
    minHeight: wrapTeamNames ? Math.ceil(d.teamFont * 1.15) : d.teamFont * 1.1,
    maxHeight: wrapTeamNames ? Math.ceil(d.teamFont * 1.15 * 2) : undefined,
    overflow: 'hidden',
  });
  const textSx = {
    maxWidth: '100%',
    fontSize: d.teamFont, fontWeight: wrapNames ? 500 : 600, lineHeight: 1.15,
    ...(wrapTeamNames
      ? {
          // Long names wrap to 2 lines, then ellipsize.
          display: '-webkit-box',
          WebkitBoxOrient: 'vertical',
          WebkitLineClamp: 2,
          whiteSpace: 'normal',
          overflowWrap: 'break-word',
          wordBreak: 'normal',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }
      : {
          display: 'inline-block',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }),
  };
  const oddLabelSx = {
    fontSize: Math.round(d.oddsFont * 0.68),
    fontWeight: 800,
    color: ODD_LABEL_COLOR,
    lineHeight: 1.2,
  };
  const oddFont = d.oddsTextFont || d.oddsFont;
  const oddCell = (label, value) => (
    <Box sx={{
      display: 'inline-flex',
      alignItems: 'center',
      gap: '3px',
      fontSize: oddFont,
      fontWeight: 700,
      lineHeight: 1.2,
      whiteSpace: 'nowrap',
      color: wrapNames ? (resolveCardFg(config) === '#0A0A0A' ? resolveCardFg(config) : resolveOddsTextColor(config)) : undefined,
    }}>
      <Box component="span" sx={{ ...oddLabelSx, fontSize: Math.round(oddFont * 0.68) }}>{label}</Box>
      <Box component="span">{value}</Box>
    </Box>
  );

  return (
    <Box data-match-card sx={{
      bgcolor: wrapNames ? resolveCardBg(config) : 'rgba(255,255,255,0.06)',
      color: wrapNames ? resolveCardFg(config) : undefined,
      border: wrapNames ? 'none' : '1px solid rgba(255,255,255,0.1)',
      borderRadius: `${d.cardRadius}px`,
      padding: d.cardPad,
      display: 'flex', flexDirection: 'column',
      // Interstitial: no card-level gap — pill is pinned; body centers teams/odds.
      gap: wrapNames ? 0 : `${d.rowGap}px`,
      justifyContent: 'flex-start',
      position: 'relative',
      overflow: 'hidden',
      boxSizing: 'border-box',
      ...(fillHeight ? {
        flex: '1 1 0', minHeight: 0, height: 0,
        justifyContent: 'center',
      } : {}),
      ...outerSx,
    }}>
      <Box sx={{ display: 'flex', justifyContent: 'center', flexShrink: 0 }}>
        <Box sx={datePillSx({
          height: d.pillH,
          fontSize: d.pillFont,
          px: d.pillH * 0.7,
          bgcolor: resolveDatePillBg(config),
          color: resolveDatePillFg(config),
        })}><Box component="span">{match.date}</Box></Box>
      </Box>
      <Box sx={wrapNames ? {
        flex: '1 1 auto', minHeight: 0, width: '100%',
        display: 'flex', flexDirection: 'column',
        justifyContent: 'center', gap: `${d.rowGap}px`,
      } : { display: 'contents' }}>
        {/* MPU + interstitial: names on the outer edges, crests inward;
            odds sit under the crest–name clusters. Interstitial keeps VS. */}
        <Box sx={{ display: 'flex', alignItems: 'center', minWidth: 0, flexShrink: 0, width: '100%' }}>
          <Box sx={{
            flex: 1, minWidth: 0, width: 0,
            justifyContent: 'flex-end',
            display: 'flex', alignItems: 'center', overflow: 'hidden',
          }}>
            <Box sx={{
              display: 'flex', alignItems: 'center', justifyContent: 'flex-end',
              gap: `${nameCrestGap}px`,
              maxWidth: '100%', minWidth: 0, width: '100%',
            }}>
              <Box sx={slotSx('right')}>
                <Box ref={homeRef} component="span" data-team-name="home" sx={textSx}>{match.home.name}</Box>
              </Box>
              <Box sx={{ flexShrink: 0 }}><TeamCrest team={match.home} size={d.crest} flat={wrapNames} /></Box>
            </Box>
          </Box>
          <Box sx={{
            fontSize: d.xFont, fontWeight: 700, opacity: 0.75, flexShrink: 0,
            mx: `${xSideGap}px`, letterSpacing: '0.02em', lineHeight: 1,
          }}>{vsText}</Box>
          <Box sx={{
            flex: 1, minWidth: 0, width: 0,
            justifyContent: 'flex-start',
            display: 'flex', alignItems: 'center', overflow: 'hidden',
          }}>
            <Box sx={{
              display: 'flex', alignItems: 'center', justifyContent: 'flex-start',
              gap: `${nameCrestGap}px`,
              maxWidth: '100%', minWidth: 0, width: '100%',
            }}>
              <Box sx={{ flexShrink: 0 }}><TeamCrest team={match.away} size={d.crest} flat={wrapNames} /></Box>
              <Box sx={slotSx('left')}>
                <Box ref={awayRef} component="span" data-team-name="away" sx={textSx}>{match.away.name}</Box>
              </Box>
            </Box>
          </Box>
        </Box>
        <Box sx={{
          display: 'flex', alignItems: 'center', minWidth: 0,
          minHeight: Math.ceil((d.oddsTextFont || d.oddsFont) * 1.2),
          // Sit directly under the teams row (no mt:auto — that sank odds
          // to the card floor and made them look clipped/too low).
          overflow: 'hidden', flexShrink: 0, width: '100%',
        }}>
          <Box sx={{ flex: 1, minWidth: 0, width: 0, display: 'flex', justifyContent: 'flex-end', pr: `${oddsInset}px` }}>
            {oddCell(ODD_OUTCOME_LABELS[0], match.odds[0])}
          </Box>
          <Box sx={{
            position: 'relative', flexShrink: 0, mx: `${xSideGap}px`,
            fontSize: d.xFont, fontWeight: 700, lineHeight: 1, letterSpacing: '0.02em',
          }}>
            <Box sx={{ visibility: 'hidden' }} aria-hidden>{vsText}</Box>
            <Box sx={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }}>
              {oddCell(ODD_OUTCOME_LABELS[1], match.odds[1])}
            </Box>
          </Box>
          <Box sx={{ flex: 1, minWidth: 0, width: 0, display: 'flex', justifyContent: 'flex-start', pl: `${oddsInset}px` }}>
            {oddCell(ODD_OUTCOME_LABELS[2], match.odds[2])}
          </Box>
        </Box>
      </Box>
    </Box>
  );
}

/** Column of match cards — same teamFont on every card (no per-card shrink). */
function MatchCardColumn({ matches, config, d, sx, fillCards = false, legacyCard }) {
  return (
    <Box sx={sx}>
      {matches.map((m, i) => (
        <MatchRow
          key={i}
          match={m}
          config={config}
          d={d}
          syncFonts
          fillHeight={fillCards === true}
          outerSx={legacyCard ? {
            height: legacyCard.height,
            flexShrink: 0,
            // px string — numeric margins get multiplied by MUI theme spacing (×8)
            marginBottom: i < matches.length - 1 ? `${legacyCard.gap}px` : 0,
            boxSizing: 'border-box',
          } : undefined}
        />
      ))}
    </Box>
  );
}

/**
 * Full-page horizontal carousel (welcome + match pages). Same easing / clone
 * wrap as MatchCarouselViewport so offer→games feels like games→games.
 */
function PageCarouselViewport({
  pageCount, visualPos, transitionOn, durationMs = 720, renderPage, sx,
}) {
  const n = Math.max(1, pageCount);
  const viewportSx = {
    overflow: 'hidden',
    width: '100%',
    height: '100%',
    minWidth: 0,
    minHeight: 0,
    boxSizing: 'border-box',
    ...sx,
  };
  if (n <= 1) {
    return (
      <Box sx={viewportSx}>
        <Box sx={{ height: '100%', width: '100%', position: 'relative' }}>
          {renderPage(0)}
        </Box>
      </Box>
    );
  }
  const pos = Math.min(Math.max(0, visualPos), n);
  const slideCount = n + 1;
  return (
    <Box sx={viewportSx}>
      <Box sx={{
        display: 'flex',
        height: '100%',
        width: `${slideCount * 100}%`,
        transform: `translateX(-${(pos * 100) / slideCount}%)`,
        transition: transitionOn ? `transform ${durationMs}ms cubic-bezier(0.32, 0.72, 0.24, 1)` : 'none',
      }}>
        {Array.from({ length: slideCount }).map((_, i) => {
          const pageIdx = i < n ? i : 0;
          return (
            <Box
              key={i}
              sx={{
                flex: `0 0 ${100 / slideCount}%`,
                width: `${100 / slideCount}%`,
                height: '100%',
                overflow: 'hidden',
                position: 'relative',
                boxSizing: 'border-box',
              }}
            >
              {renderPage(pageIdx)}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

/**
 * Horizontal match carousel — only the cards slide; logo / CTA / dots / legal
 * footer stay fixed (mirrors GAM dba-runtime + production carousel.css).
 */
function MatchCarouselViewport({
  matchSlideCount, matchesPerSlide, visualPos, transitionOn, durationMs = 720,
  renderSlide, sx, pillPad = 8, isolateSlides = false,
}) {
  // Clip the viewport always. Per-slide overflow:hidden is required for banner
  // (absolute X/odds from off-screen slides used to paint into the visible card).
  const viewportSx = {
    overflow: 'hidden',
    width: '100%',
    minWidth: 0,
    minHeight: 0,
    flexShrink: 0,
    pt: `${pillPad}px`,
    boxSizing: 'border-box',
    ...sx,
  };
  const slideClipSx = {
    overflow: isolateSlides ? 'hidden' : 'visible',
    minWidth: 0,
    boxSizing: 'border-box',
  };
  const n = matchSlideCount;
  if (n <= 1) {
    const matches = DBA_SAMPLE_MATCHES.slice(0, matchesPerSlide);
    return (
      <Box sx={viewportSx}>
        <Box sx={{ ...slideClipSx, height: '100%', width: '100%' }}>
          {renderSlide(matches, { minWidth: 0, flexShrink: 0, height: '100%', width: '100%' })}
        </Box>
      </Box>
    );
  }

  const pos = Math.min(Math.max(0, visualPos), n);
  const slideCount = n + 1;

  return (
    <Box sx={viewportSx}>
      <Box sx={{
        display: 'flex',
        height: '100%',
        width: `${slideCount * 100}%`,
        transform: `translateX(-${(pos * 100) / slideCount}%)`,
        transition: transitionOn ? `transform ${durationMs}ms cubic-bezier(0.32, 0.72, 0.24, 1)` : 'none',
      }}>
        {Array.from({ length: slideCount }).map((_, i) => {
          const slideIdx = i < n ? i : 0;
          const start = slideIdx * matchesPerSlide;
          const matches = DBA_SAMPLE_MATCHES.slice(start, start + matchesPerSlide);
          return (
            <Box
              key={i}
              sx={{
                ...slideClipSx,
                flex: `0 0 ${100 / slideCount}%`,
                width: `${100 / slideCount}%`,
                height: '100%',
              }}
            >
              {renderSlide(matches, { minWidth: 0, flexShrink: 0, height: '100%', width: '100%' })}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

export default function AdPreview({
  config, sizeId, bookmaker, scale = 1, slideIdx = 0, countries = [],
  displayPos, transitionOn = true, carouselDurationMs = 720,
}) {
  const [w, h] = SIZE_DIMS[sizeId] || [300, 250];
  const isInterstitial = isInterstitialSize(sizeId);
  const isBanner = sizeId === '320x50';
  const radius = config.radius || 8;
  const isBrazil = Array.isArray(countries) && countries.includes('BR');
  const useBrazilBand = isBrazil && !!config.legal?.enabled;
  // ~10% of ad height; floor so the two-line SPA/MF copy stays readable.
  const brazilBandH = Math.max(isBanner ? 12 : 25, Math.round(h * 0.1));

  const isMpu = !isBanner && !isInterstitial;
  const mpuStackRef = useRef(null);
  const mpuAdRef = useRef(null);
  // Height (px) of the empty band from ad top → top edge of the match stack.
  // Logo is flex-centered inside that band so it sits exactly mid-gap.
  const [mpuGapH, setMpuGapH] = useState(0);
  const mpuLogoH = useBrazilBand ? MPU_LAYOUT.logo.brazil.h : MPU_LAYOUT.logo.default.h;

  // Brazil (SPA/MF): full-width disclaimer band (~10% of ad).
  // 18+ is a badge; copy is the Ministério da Fazenda sentence only.
  const brazilLegalText = (() => {
    const raw = (config.legal?.text || BRAZIL_LEGAL_FALLBACK_TEXT).trim();
    return raw.replace(/^\s*18\+?\s*JOGUE COM RESPONSABILIDADE\.?\s*/i, '').trim() || BRAZIL_LEGAL_FALLBACK_TEXT;
  })();
  const renderBrazilLegalBand = (heightPx, fontSize, badgeSize, fontWeight = 700) => (
    <Box sx={{
      position: 'absolute', left: 0, right: 0, bottom: 0, height: heightPx, zIndex: 2,
      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: `${Math.max(4, heightPx * 0.14)}px`,
      px: `${Math.max(3, heightPx * 0.12)}px`, py: `${Math.max(1, heightPx * 0.06)}px`, boxSizing: 'border-box',
      bgcolor: config.legal?.bgColor || LEGAL_BAND_BG_DEFAULT, color: config.legal?.color || '#FFFFFF',
      fontSize, lineHeight: 1.15, fontWeight, textAlign: 'left',
      pointerEvents: 'none',
    }}>
      <Age18PlusBadge size={badgeSize} />
      {config.legal?.logo && <Box component="img" src={config.legal.logo} alt="" sx={{ height: badgeSize, width: 'auto', flexShrink: 0 }} />}
      <Box component="span" sx={{ whiteSpace: 'normal', overflow: 'hidden', letterSpacing: '0.01em', flex: 1, minWidth: 0 }}>
        {brazilLegalText}
      </Box>
    </Box>
  );

  /** Non-Brazil corner strip — 18+ + flexible disclaimer that fits the footer slot. */
  const renderLegalStrip = ({
    left, right, bottom, fontSize, badgeSize, logoH, gap = '3px', text, lines = 2,
  }) => (
    <Box sx={{
      position: 'absolute', left, right, bottom, zIndex: 2,
      display: 'flex', alignItems: 'center', gap: '6px',
      height: lines === 1 ? 12 : undefined,
      maxHeight: lines === 1 ? 12 : undefined,
      overflow: 'hidden',
      boxSizing: 'border-box',
      WebkitTextSizeAdjust: '100%',
      textSizeAdjust: '100%',
      fontSize, color: config.legal?.color || config.text, opacity: 0.85,
      pointerEvents: 'none',
    }}>
      <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap, flexShrink: 0 }}>
        {config.legal?.logo && <Box component="img" src={config.legal.logo} alt="" sx={{ height: logoH ?? Math.max(7, badgeSize * 0.6), width: 'auto' }} />}
        <Age18PlusBadge size={badgeSize} />
      </Box>
      <FitLegalStripText
        text={text || config.legal?.text || '18+ · BeGambleAware.org'}
        baseFont={fontSize}
        minFont={Math.max(3.5, fontSize * 0.55)}
        lines={lines}
        sx={{ textDecoration: 'none' }}
      />
    </Box>
  );

  const wo = config.welcomeOffer || {};
  const woCtaText = (wo.ctaText && wo.ctaText.trim()) || config.ctaText;
  const woCtaBg = wo.ctaColor || config.cta;
  const woCtaFg = wo.ctaTextColor || invertText(woCtaBg);
  const woHeadline = wo.headline || 'Get £30 in Free Bets';
  const woSubtext = wo.subtext || 'Bet £10, get £30 when you sign up';
  const woTerms = wo.terms || 'New customers only · 18+ · T&Cs apply';
  const woPillText = (wo.pillText && wo.pillText.trim()) || 'Welcome offer';
  const woPillBg = wo.pillColor || '#FFC107';
  const woPillFg = wo.pillTextColor || invertText(woPillBg);

  const matchesPerSlide = isInterstitial ? 3 : isBanner ? 1 : 2;
  const matchSlideCount = Math.max(1, Math.ceil(DBA_SAMPLE_MATCHES.length / matchesPerSlide));
  const hasWelcome = !!wo.enabled;
  const totalSlides = (hasWelcome ? 1 : 0) + matchSlideCount;
  const safeIdx = totalSlides ? ((slideIdx % totalSlides) + totalSlides) % totalSlides : 0;
  // Logical welcome page (dots / CTA). Visual slide uses pageVisualPos so the
  // offer→games handoff animates like games→games instead of a hard cut.
  const onWelcome = hasWelcome && (
    safeIdx === 0
    || displayPos === 0
    || (displayPos != null && displayPos === totalSlides)
  );
  const showWelcome = onWelcome;
  const pageVisualPos = displayPos != null
    ? Math.min(Math.max(0, displayPos), totalSlides)
    : safeIdx;

  // MPU logo: flex-center in the measured band between ad top and top card.
  // With welcome enabled the match stack stays mounted inside the page carousel
  // (including off-screen), so we still measure it during the offer slide.
  useLayoutEffect(() => {
    if (!isMpu) {
      setMpuGapH(0);
      return undefined;
    }

    const measure = () => {
      const stack = mpuStackRef.current;
      const ad = mpuAdRef.current;
      if (!stack || !ad) return;
      const adRect = ad.getBoundingClientRect();
      const stackRect = stack.getBoundingClientRect();
      // wrap uses transform: scale(scale) — convert screen px → local layout px.
      const sy = ad.offsetHeight ? (adRect.height / ad.offsetHeight) : 1;
      const cardTop = Math.max(0, (stackRect.top - adRect.top) / (sy || 1));
      setMpuGapH((prev) => (Math.abs(prev - cardTop) < 0.5 ? prev : cardTop));
    };

    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (mpuStackRef.current) ro?.observe(mpuStackRef.current);
    const t1 = requestAnimationFrame(measure);
    const t2 = window.setTimeout(measure, 50);
    const t3 = window.setTimeout(measure, 250);
    return () => {
      ro?.disconnect();
      cancelAnimationFrame(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [isMpu, hasWelcome, mpuLogoH, slideIdx, sizeId, useBrazilBand, scale]);



  const matchSlideIdx = hasWelcome ? safeIdx - 1 : safeIdx;

  const carouselPos = displayPos != null
    ? (hasWelcome ? Math.max(0, displayPos - 1) : displayPos)
    : Math.max(0, matchSlideIdx);
  const matchTrackPos = matchSlideCount > 1
    ? Math.min(Math.max(0, carouselPos), matchSlideCount)
    : Math.max(0, matchSlideIdx);

  // If the welcome slide has its own background override, build a bgCss
  // input from the welcomeOffer.* fields. Otherwise welcome slides inherit
  // the main slide's bgCss(config).
  const welcomeBgConfig = wo.bgEnabled ? {
    bgType:    wo.bgType    || 'solid',
    bg:        wo.bg        || config.bg,
    bg2:       wo.bg2,
    bgAngle:   wo.bgAngle,
    bgImage:   wo.bgImage,
    bgOverlay: wo.bgOverlay,
  } : null;
  const welcomeBg = welcomeBgConfig ? bgCss(welcomeBgConfig) : null;

  // `customBg` lets a render function (welcome variants) override the main
  // bgCss(config) without otherwise duplicating the wrap layout.
  const wrap = (children, pad, customBg, rootRef = null) => (
    <Box ref={rootRef} sx={{
      width: w, height: h,
      background: customBg || bgCss(config), color: config.text,
      borderRadius: `${radius}px`, overflow: 'hidden',
      fontFamily: '"365 Sans", Inter, sans-serif',
      display: 'flex', flexDirection: 'column',
      padding: pad,
      boxSizing: 'border-box', position: 'relative',
      transform: `scale(${scale})`, transformOrigin: 'top left',
    }}>{children}</Box>
  );

  // In-ad carousel page indicator. Production serves dots inside the ad
  // (carousel.css: .dots { position: absolute; bottom: 0 } + per-format heights),
  // so the prototype renders them inside the wrap too — but as a FLEX-FLOW
  // child placed after the CTA. That way the column layout guarantees the
  // dots sit below the CTA regardless of padding or absolute positioning.
  //
  //   rowHeight: px the dots row reserves in the flex flow
  //   dotSize:   px diameter of each dot
  //   mt:        margin-top above the row (gap from CTA)
  //
  // Hidden when there's only one slide and for banner (production also skips
  // dots for banner: `!baseUtils.isBanner() && container.appendChild(dots)`).
  const renderInAdDots = ({ rowHeight, dotSize, mt = 6, absoluteBottom }) => (
    !isBanner && totalSlides > 1 ? (
      <Box sx={{
        height: rowHeight,
        ...(absoluteBottom != null
          ? { position: 'absolute', left: 0, right: 0, bottom: absoluteBottom, zIndex: 3 }
          : { mt: `${mt}px`, flexShrink: 0 }),
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        pointerEvents: 'none',
      }}>
        <CarouselDots count={totalSlides} active={safeIdx} color={config.text} dotSize={dotSize} />
      </Box>
    ) : null
  );

  const renderMatchCarousel = (d, {
    cardGap, columnSx, bannerDense, pillPad, fillCards, legacyCard, slidePadX = 0,
  } = {}) => (
    <MatchCarouselViewport
      matchSlideCount={matchSlideCount}
      matchesPerSlide={matchesPerSlide}
      visualPos={matchTrackPos}
      transitionOn={transitionOn}
      durationMs={carouselDurationMs}
      pillPad={pillPad ?? Math.ceil((d.pillH || 16) / 2)}
      isolateSlides={isBanner}
      sx={columnSx}
      renderSlide={(matches, innerSx) => (
        isBanner ? (
          <Box sx={{
            ...innerSx,
            display: 'flex', alignItems: 'stretch', justifyContent: 'center',
            height: '100%', minHeight: 0, overflow: 'hidden',
          }}>
            <BannerMatchSection
              match={matches[0] || DBA_SAMPLE_MATCHES[0]}
              config={config}
              dense={bannerDense}
              alignKey={matchTrackPos}
            />
          </Box>
        ) : (
          <MatchCardColumn
            matches={matches}
            config={config}
            d={d}
            fillCards={fillCards}
            legacyCard={legacyCard}
            sx={{
              display: 'flex', flexDirection: 'column',
              gap: legacyCard ? 0 : `${cardGap ?? d.rowGap}px`,
              ...innerSx,
              ...(slidePadX ? {
                px: `${slidePadX}px`,
                boxSizing: 'border-box',
              } : {}),
              ...(fillCards ? { height: '100%', minHeight: 0, flex: '1 1 auto' } : {}),
              ...(legacyCard ? {
                flex: '1 1 auto',
                minHeight: 0,
                height: '100%',
                // Center stack when tall shells leave leftover under the card cap.
                justifyContent: 'center',
                gap: 0,
                boxSizing: 'border-box',
              } : {}),
            }}
          />
        )
      )}
    />
  );

  // BANNER · 320×50
  const renderBanner = () => {
    // A point (x, y) measured from a rounded corner is clipped if it falls
    // inside the corner square but outside the curve. The diagonal safe
    // inset — where the curve passes through — is radius * (1 - 1/√2). Use
    // that to inset the bottom legal strip so it never gets clipped, no
    // matter how aggressive the border-radius is. Clamp to the visual
    // minimums we already use when the radius is small.
    const cornerInset = radius * (1 - 1 / Math.SQRT2);
    const legalSideInset = Math.max(4, cornerInset);
    // Pin legal to the bottom edge so it sits below odds / CTA.
    const legalBottomInset = 2;
    // Sizes: edit BANNER.default / BANNER.brazil at the top of this file.
    const b = useBrazilBand ? BANNER.brazil : BANNER.default;
    const hasLegalStrip = !!(config.legal?.enabled && !useBrazilBand);
    // Banner legal is single-line (~12px); never reserve a second line here.
    const footerClearance = useBrazilBand
      ? brazilBandH + b.contentGap
      : (hasLegalStrip ? Math.max(14, Math.ceil(b.legal.fontSize) + 9) : 2);
    const lift = useBrazilBand ? (b.lift || 0) : 0;
    const sideColSx = {
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      pb: `${footerClearance}px`, boxSizing: 'border-box', minWidth: 0,
      transform: lift ? `translateY(-${lift}px)` : undefined,
    };
    // Match column: pill sits ~2–3px from the ad top; BannerMatchSection uses a
    // fixed equal gap between pill · teams · odds.
    const matchColSx = {
      display: 'flex', alignItems: 'stretch', justifyContent: 'flex-start',
      pt: `${b.topPad}px`,
      pb: `${footerClearance}px`,
      boxSizing: 'border-box',
      minWidth: 0,
      minHeight: 0,
    };
    return (
      <Box data-dba-banner sx={{
        width: w, height: h,
        background: bgCss(config), color: config.text,
        borderRadius: `${radius}px`, overflow: 'hidden',
        fontFamily: '"365 Sans", Inter, sans-serif',
        display: 'grid', gridTemplateColumns: 'auto 1fr auto',
        alignItems: 'stretch',
        columnGap: `${b.colGap}px`,
        padding: `0 ${b.sidePad}px`,
        boxSizing: 'border-box', position: 'relative',
        transform: `scale(${scale})`, transformOrigin: 'top left',
      }}>
        <Box sx={sideColSx}>
          <LogoThumb bg={bookmaker.logoBg} fg={bookmaker.logoFg} initials={bookmaker.initials} imageUrl={resolveLogoUrl(bookmaker, config)} size={b.logoSize} radius={4} bare />
        </Box>
        <Box sx={matchColSx}>
          {renderMatchCarousel(
            useBrazilBand ? BANNER.brazil.match : BANNER.default.match,
            {
              bannerDense: useBrazilBand,
              pillPad: 0,
              columnSx: { height: '100%', width: '100%', flex: 1, minHeight: 0, pt: 0 },
            },
          )}
        </Box>
        <Box sx={sideColSx}>
          <Box component="button" sx={{
            background: config.cta, color: config.ctaTextColor || invertText(config.cta),
            border: 'none', height: b.ctaH, px: `${b.ctaPx}px`,
            borderRadius: `${Math.min(radius, 4)}px`,
            fontSize: b.ctaFont, fontWeight: 700, cursor: 'pointer',
            fontFamily: 'inherit', whiteSpace: 'nowrap', letterSpacing: '0.01em',
          }}>{config.ctaText}</Box>
        </Box>
        {/* Bottom regulatory strip — both the 18+ badge and the legal text
            are gated on config.legal.enabled. pointerEvents: none keeps the
            CTA clickable through it. Inset by the diagonal safe distance so
            nothing gets clipped by the rounded corners. */}
        {config.legal && config.legal.enabled && (
          useBrazilBand ? renderBrazilLegalBand(brazilBandH, b.legal.fontSize, b.legal.badgeSize) : (
            config.legal.text ? renderLegalStrip({
              left: legalSideInset, right: legalSideInset, bottom: legalBottomInset,
              fontSize: b.legal.fontSize, badgeSize: b.legal.badgeSize, logoH: b.legal.logoH, gap: '2px',
              text: config.legal.text,
              lines: 1,
            }) : null
          )
        )}
      </Box>
    );
  };

  // MPU · 300×250 — logo fixed at top-center; match cards centered in the band below.
  // When welcome is on, offer + match pages share one PageCarouselViewport so the
  // handoff uses the same slide easing as games→games (no hard cut).
  const renderMPU = () => {
    const d = useBrazilBand
      ? { cardRadius: 11, cardPad: '8px 10px 9px', pillH: 14, pillFont: 8,
          teamsGap: 5, xSideGap: 10, teamFont: 9, crest: 17.25, xFont: 10,
          oddsGap: 10, oddsFont: 9, oddsDot: 4, rowGap: 4, wrapTeamNames: true }
      : { cardRadius: 12, cardPad: '8px 12px 10px', pillH: 16, pillFont: 9,
          teamsGap: 6, xSideGap: 12, teamFont: 10, crest: 20.7, xFont: 11,
          oddsGap: 12, oddsFont: 10, oddsDot: 5, rowGap: 5, wrapTeamNames: true };
    const sidePad = useBrazilBand ? MPU_LAYOUT.sidePad.brazil : MPU_LAYOUT.sidePad.default;
    const pillPad = useBrazilBand ? MPU_LAYOUT.pillPad.brazil : MPU_LAYOUT.pillPad.default;
    const cardGap = useBrazilBand ? MPU_LAYOUT.cardGap.brazil : MPU_LAYOUT.cardGap.default;
    const ctaH = useBrazilBand ? 26 : 30;
    const ctaFont = useBrazilBand ? 11 : 12;
    const dotsRowH = 10;
    const dotsGap = 4;
    const ctaGapAboveDots = 4;
    const hasLegalStrip = !!(config.legal?.enabled && !useBrazilBand);
    // Non-Brazil strip can wrap to 2 lines — keep dots/CTA clear of that band.
    const legalStripReserve = 18;
    const legalStripFont = 5.5;
    const dotsBottom = useBrazilBand
      ? brazilBandH + dotsGap
      : (hasLegalStrip ? legalStripReserve : 6);
    const ctaBottom = dotsBottom + dotsRowH + ctaGapAboveDots;
    const bottomPad = ctaBottom + ctaH;
    // MPU logo: hard 28px image height, centered in the mid-gap band.
    // Position with top offset (no flex height clamp) so nothing can shrink it.
    const logoFitH = 28;
    const logoUrl = resolveLogoUrl(bookmaker, config);
    const logoWrapSx = {
      position: 'absolute',
      top: Math.max(0, (mpuGapH - logoFitH) / 2),
      left: 0,
      right: 0,
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      pointerEvents: 'none',
      zIndex: 2,
    };
    const stackSx = {
      position: 'absolute',
      top: MPU_LAYOUT.axisY,
      left: sidePad,
      right: sidePad,
      transform: 'translateY(-50%)',
    };
    const ctaBg = onWelcome ? woCtaBg : config.cta;
    const ctaFg = onWelcome ? woCtaFg : (config.ctaTextColor || invertText(config.cta));
    const ctaLabel = onWelcome ? woCtaText : config.ctaText;
    const headFont = useBrazilBand ? 18 : 22;
    const subFont = useBrazilBand ? 10 : 11;
    const termsFont = useBrazilBand ? 7 : 8;
    const welcomeLogoSize = useBrazilBand ? 32 : 42;
    const welcomeGap = useBrazilBand ? 4 : 6;
    const welcomeTopPad = useBrazilBand ? 8 : 10;

    const renderWelcomePage = () => (
      <Box sx={{
        height: '100%', width: '100%', boxSizing: 'border-box',
        display: 'flex', flexDirection: 'column',
        pt: `${welcomeTopPad}px`,
        background: welcomeBg || undefined,
      }}>
        <Box sx={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          mb: useBrazilBand ? '4px' : '8px', px: `${sidePad}px`, flexShrink: 0,
        }}>
          <LogoThumb
            bg={bookmaker.logoBg} fg={bookmaker.logoFg} initials={bookmaker.initials}
            imageUrl={logoUrl} size={welcomeLogoSize} radius={6} bare
          />
          <Box sx={{
            padding: useBrazilBand ? '2px 6px 1px' : '3px 8px 1px', borderRadius: 999,
            bgcolor: woPillBg, color: woPillFg,
            fontSize: useBrazilBand ? 8 : 9, fontWeight: 800, lineHeight: 1,
            letterSpacing: '0.06em', textIndent: '0.06em',
            textTransform: 'uppercase', textAlign: 'center',
          }}>{woPillText}</Box>
        </Box>
        <Box sx={{
          flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center',
          alignItems: 'center', gap: `${welcomeGap}px`, textAlign: 'center',
          px: `${sidePad + 4}px`, minHeight: 0, boxSizing: 'border-box',
        }}>
          {wo.image && (
            <Box component="img" src={wo.image} alt="" sx={{
              maxHeight: useBrazilBand ? 36 : 50, maxWidth: '100%', objectFit: 'contain', mb: '2px',
            }} />
          )}
          <Box sx={{ fontSize: headFont, fontWeight: 800, lineHeight: 1.05, letterSpacing: '-0.02em' }}>{woHeadline}</Box>
          <Box sx={{ fontSize: subFont, opacity: 0.8, lineHeight: 1.25 }}>{woSubtext}</Box>
          <Box sx={{ fontSize: termsFont, opacity: 0.55, lineHeight: 1.2, mt: '2px' }}>{woTerms}</Box>
        </Box>
      </Box>
    );

    const renderMatchPage = (matchIdx) => {
      const start = Math.max(0, matchIdx) * matchesPerSlide;
      const matches = DBA_SAMPLE_MATCHES.slice(start, start + matchesPerSlide);
      return (
        <Box sx={{ position: 'relative', width: '100%', height: '100%' }}>
          <Box sx={logoWrapSx}>
            <LogoThumb
              bg={bookmaker.logoBg} fg={bookmaker.logoFg} initials={bookmaker.initials}
              imageUrl={logoUrl} size={34} height={28} radius={6} bare
            />
          </Box>
          <Box ref={matchIdx === 0 ? mpuStackRef : undefined} sx={stackSx}>
            <Box sx={{ pt: `${pillPad}px`, boxSizing: 'border-box', width: '100%' }}>
              <MatchCardColumn
                matches={matches}
                config={config}
                d={d}
                sx={{
                  display: 'flex', flexDirection: 'column',
                  gap: `${cardGap}px`,
                  minWidth: 0, flexShrink: 0, width: '100%',
                }}
              />
            </Box>
          </Box>
        </Box>
      );
    };

    const chrome = (
      <>
        <Box component="button" sx={{
          background: ctaBg, color: ctaFg,
          border: 'none', height: ctaH,
          position: 'absolute', left: sidePad, right: sidePad, bottom: ctaBottom, zIndex: 2,
          borderRadius: `${Math.min(radius, 6)}px`,
          fontSize: ctaFont, fontWeight: 700, cursor: 'pointer',
          fontFamily: 'inherit', letterSpacing: '0.01em',
        }}>{ctaLabel}</Box>
        {renderInAdDots({ rowHeight: dotsRowH, dotSize: 4, absoluteBottom: dotsBottom })}
        {config.legal && config.legal.enabled && (
          useBrazilBand ? renderBrazilLegalBand(brazilBandH, 7, 11) : renderLegalStrip({
            left: 6, right: 6, bottom: 2, fontSize: legalStripFont, badgeSize: 11, logoH: 7,
            text: config.legal.text || '18+ · BeGambleAware.org',
          })
        )}
      </>
    );

    if (hasWelcome) {
      return wrap(
        <>
          <Box sx={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: bottomPad }}>
            <PageCarouselViewport
              pageCount={totalSlides}
              visualPos={pageVisualPos}
              transitionOn={transitionOn}
              durationMs={carouselDurationMs}
              renderPage={(pageIdx) => (
                pageIdx === 0 ? renderWelcomePage() : renderMatchPage(pageIdx - 1)
              )}
            />
          </Box>
          {chrome}
        </>,
        `0px 0px ${bottomPad}px`,
        null,
        mpuAdRef,
      );
    }

    return wrap(
      <>
        <Box sx={logoWrapSx}>
          {/* Fixed box (matches GAM .logo 51×42 scaled to 28px tall) so NoBG
              and with-BG Cloudinary assets render at the same visual size. */}
          <LogoThumb
            bg={bookmaker.logoBg}
            fg={bookmaker.logoFg}
            initials={bookmaker.initials}
            imageUrl={logoUrl}
            size={34}
            height={28}
            radius={6}
            bare
          />
        </Box>
        <Box ref={mpuStackRef} sx={stackSx}>
          {renderMatchCarousel(d, {
            cardGap,
            columnSx: { flexShrink: 0, width: '100%' },
            pillPad,
          })}
        </Box>
        {chrome}
      </>,
      // No horizontal pad (GAM .ad padding:0). sidePad is on stack/CTA only.
      // Bottom pad reserves the pinned CTA + dots stack above the legal footer.
      `0px 0px ${bottomPad}px`,
      null,
      mpuAdRef,
    );
  };

  // INTERSTITIAL · CMS preview 640×1280; GAM 320×480 (+ other tall slots).
  // Cards size to available height but CAP by true width so tall preview
  // doesn't inflate empty card chrome. Leftover height centers the stack.
  const renderInterstitial = () => {
    const vw = (pct) => Math.round(w * (pct / 100));
    const designScale = Math.max(0.85, Math.min(2.2, h / (w * 1.5)));
    const we = w * designScale;
    const vwe = (pct) => Math.round(we * (pct / 100));
    // Logo from TRUE width (not we) + hard px cap — inflated we made Betsson
    // ~500px wide while Cloudinary masters are ~140–400px → pixelated.
    const interstitialLogoW = Math.min(Math.round(w * 0.48), 200);
    const interstitialLogoH = Math.max(28, Math.min(Math.round(w * 0.07), 48));
    const padTop = 24;
    const logoTop = Math.max(8, Math.round(w * 0.02));
    const logoMb = Math.max(6, Math.round(w * 0.012));
    const logoBlock = logoTop + interstitialLogoH + logoMb;
    const ctaH = Math.max(44, Math.min(Math.round(w * 0.12), Math.round(h * 0.065), 64));
    const dotsH = Math.max(12, Math.min(Math.round(w * 0.028), 18));
    const ctaZoneExtra = Math.max(10, Math.round(w * 0.03));
    const ctaBlock = dotsH + ctaH + ctaZoneExtra;
    const bottomPad = useBrazilBand ? brazilBandH : (config.legal?.enabled ? 48 : 0);
    const sidePad = Math.round(w * 0.05);
    const matchesEst = Math.max(160, h - padTop - logoBlock - ctaBlock - bottomPad - 8);
    const cardsPerSlide = 3;
    const cardGap = Math.max(10, Math.min(Math.round(matchesEst * 0.04), Math.round(w * 0.05)));
    // Cap card height by width so 640×1280 doesn't make ~300px empty cards.
    const maxCardH = Math.round(w * 0.38);
    const cardH = Math.max(72, Math.min(
      maxCardH,
      Math.floor((matchesEst - cardGap * (cardsPerSlide - 1)) / cardsPerSlide),
    ));
    // Team names read larger than bold odds (odds ~20% smaller).
    const teamFont = Math.max(13, Math.min(Math.round(w * 0.048), Math.round(cardH * 0.135)));
    const crest = Math.max(28, Math.min(Math.round(w * 0.1), Math.round(cardH * 0.3)));
    const oddsFont = Math.max(12, Math.min(Math.round(w * 0.038), Math.round(cardH * 0.11)));
    const oddsTextFont = Math.min(oddsFont, teamFont - 1);
    const innerGap = Math.max(5, Math.min(10, Math.round(cardH * 0.04)));
    const cardPadTop = Math.max(6, Math.min(10, Math.round(cardH * 0.045)));
    const cardPadBottom = Math.max(8, Math.round(cardH * 0.05));
    const d = {
      cardRadius: Math.max(10, Math.round(w * 0.03)),
      cardPad: `${cardPadTop}px ${Math.round(w * 0.04)}px ${cardPadBottom}px`,
      pillH: Math.max(16, Math.min(Math.round(w * 0.05), Math.round(cardH * 0.13))),
      pillFont: Math.max(10, Math.min(Math.round(w * 0.03), Math.round(cardH * 0.085))),
      teamsGap: Math.max(4, Math.round(w * 0.012)),
      xSideGap: Math.max(6, Math.round(w * 0.016)),
      teamFont,
      crest, xFont: Math.round(teamFont * 0.85),
      oddsGap: Math.max(4, Math.round(w * 0.014)),
      oddsFont, oddsTextFont, oddsDot: Math.max(6, Math.round(w * 0.018)),
      rowGap: innerGap,
      wrapNames: true,
      wrapTeamNames: true,
    };
    const ctaFont = Math.max(14, Math.min(Math.round(w * 0.045), Math.round(ctaH * 0.4)));
    const dots = renderInAdDots({ rowHeight: dotsH, dotSize: Math.max(5, Math.round(w * 0.01)), mt: 0 });
    const ctaZone = (
      <Box sx={{
        flexShrink: 0,
        mt: 'auto',
        pt: `${Math.max(6, Math.round(w * 0.015))}px`,
        pb: `${Math.max(8, Math.round(w * 0.02))}px`,
        display: 'flex', flexDirection: 'column', alignItems: 'center',
        width: '100%', gap: `${Math.max(6, Math.round(w * 0.015))}px`,
      }}>
        {dots}
        <Box component="button" sx={{
          background: config.cta, color: config.ctaTextColor || invertText(config.cta),
          border: 'none', width: '92%', height: ctaH, minHeight: 44,
          position: 'relative', flexShrink: 0,
          borderRadius: `${Math.max(8, Math.round(w * 0.02))}px`,
          fontSize: ctaFont, fontWeight: 700, cursor: 'pointer',
          fontFamily: 'inherit', letterSpacing: '0.01em',
          boxShadow: '0 2px 4px 0 rgba(0, 32, 27, 0.69)',
        }}>{config.ctaText}</Box>
      </Box>
    );
    return wrap(
      <>
        <Box sx={{
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          mt: `${logoTop}px`, mb: `${logoMb}px`, flexShrink: 0,
        }}>
          <LogoThumb bg={bookmaker.logoBg} fg={bookmaker.logoFg} initials={bookmaker.initials} imageUrl={resolveLogoUrl(bookmaker, config)} size={interstitialLogoW} height={interstitialLogoH} radius={vw(2)} bare />
        </Box>
        {renderMatchCarousel(d, {
          fillCards: false,
          cardGap,
          legacyCard: { height: cardH, gap: cardGap },
          // Side pad on each slide so neighbouring game cards don't kiss mid-swipe.
          slidePadX: Math.max(8, Math.round(w * 0.025)),
          columnSx: {
            flex: '1 1 0',
            minHeight: 0,
            height: 'auto',
            overflow: 'hidden',
            flexShrink: 1,
            // Center the card stack when tall slots leave leftover height.
            justifyContent: 'center',
            pt: `${Math.max(4, Math.round(w * 0.008))}px`,
          },
          pillPad: 0,
        })}
        {ctaZone}
        {useBrazilBand ? renderBrazilLegalBand(brazilBandH, vw(2.0), 31, 600) : (
          config.legal && config.legal.enabled ? renderLegalStrip({
            left: '1%', right: '1%', bottom: '0.5%',
            fontSize: vw(2.4), badgeSize: 31, logoH: 22, gap: '8px',
            text: config.legal.text || '18+ · BeGambleAware.org',
          }) : null
        )}
      </>,
      `${padTop}px ${sidePad}px ${bottomPad}px`
    );
  };

  // ===== Welcome offer slides =====
  const renderWelcomeBanner = () => {
    // Sizes: edit BANNER.default / BANNER.brazil at the top of this file.
    // Legal footer + 18+ must match renderBanner (offer slide was missing them).
    const b = useBrazilBand ? BANNER.brazil : BANNER.default;
    const cornerInset = radius * (1 - 1 / Math.SQRT2);
    const legalSideInset = Math.max(4, cornerInset);
    const legalBottomInset = 2;
    const hasLegalStrip = !!(config.legal?.enabled && !useBrazilBand);
    const footerClearance = useBrazilBand
      ? brazilBandH + b.contentGap
      : (hasLegalStrip ? Math.max(14, Math.ceil(b.legal.fontSize) + 9) : 2);
    const lift = useBrazilBand ? (b.lift || 0) : 0;
    const colSx = {
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      pb: `${footerClearance}px`, boxSizing: 'border-box', minWidth: 0,
      transform: lift ? `translateY(-${lift}px)` : undefined,
    };
    return (
      <Box sx={{
        width: w, height: h,
        // Use the welcome override if set; otherwise inherit the main slide's bg.
        background: welcomeBg || bgCss(config), color: config.text,
        borderRadius: `${radius}px`, overflow: 'hidden',
        fontFamily: '"365 Sans", Inter, sans-serif',
        display: 'grid', gridTemplateColumns: 'auto 1fr auto',
        alignItems: 'stretch',
        columnGap: `${b.colGap}px`,
        padding: `0 ${b.sidePad}px`,
        boxSizing: 'border-box', position: 'relative',
        transform: `scale(${scale})`, transformOrigin: 'top left',
      }}>
        <Box sx={colSx}>
          <LogoThumb bg={bookmaker.logoBg} fg={bookmaker.logoFg} initials={bookmaker.initials} imageUrl={resolveLogoUrl(bookmaker, config)} size={b.logoSize} radius={4} bare />
        </Box>
        <Box sx={{ ...colSx, flexDirection: 'column', gap: '1px', lineHeight: 1.1, textAlign: 'center' }}>
          <Box sx={{ fontSize: b.welcome.headFont, fontWeight: 800, letterSpacing: '-0.01em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>{woHeadline}</Box>
          <Box sx={{ fontSize: b.welcome.subFont, opacity: 0.8, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>{woSubtext}</Box>
        </Box>
        <Box sx={colSx}>
          <Box component="button" sx={{
            background: woCtaBg, color: woCtaFg,
            border: 'none', height: b.ctaH, px: `${b.ctaPx}px`,
            borderRadius: `${Math.min(radius, 4)}px`,
            fontSize: b.welcome.ctaFont, fontWeight: 700, cursor: 'pointer',
            fontFamily: 'inherit', whiteSpace: 'nowrap', letterSpacing: '0.01em',
          }}>{woCtaText}</Box>
        </Box>
        {config.legal && config.legal.enabled && (
          useBrazilBand ? renderBrazilLegalBand(brazilBandH, b.legal.fontSize, b.legal.badgeSize) : (
            config.legal.text ? renderLegalStrip({
              left: legalSideInset, right: legalSideInset, bottom: legalBottomInset,
              fontSize: b.legal.fontSize, badgeSize: b.legal.badgeSize, logoH: b.legal.logoH, gap: '2px',
              text: config.legal.text,
              lines: 1,
            }) : null
          )
        )}
      </Box>
    );
  };

  const renderWelcomeMPU = () => {
    // CTA / dots / legal geometry must match renderMPU so the button does not
    // jump when the carousel moves between the offer slide and match slides.
    const sidePad = useBrazilBand ? MPU_LAYOUT.sidePad.brazil : MPU_LAYOUT.sidePad.default;
    const logoSize = useBrazilBand ? 32 : 42;
    const headFont = useBrazilBand ? 18 : 22;
    const subFont = useBrazilBand ? 10 : 11;
    const termsFont = useBrazilBand ? 7 : 8;
    const imgMax = useBrazilBand ? 36 : 50;
    const ctaH = useBrazilBand ? 26 : 30;
    const ctaFont = useBrazilBand ? 11 : 12;
    const gap = useBrazilBand ? 4 : 6;
    const topPad = useBrazilBand ? 8 : 10;
    const dotsRowH = 10;
    const dotsGap = 4;
    const ctaGapAboveDots = 4;
    const hasLegalStrip = !!(config.legal?.enabled && !useBrazilBand);
    const legalStripReserve = 18;
    const dotsBottom = useBrazilBand
      ? brazilBandH + dotsGap
      : (hasLegalStrip ? legalStripReserve : 6);
    const ctaBottom = dotsBottom + dotsRowH + ctaGapAboveDots;
    const bottomPad = ctaBottom + ctaH;
    return wrap(
      <>
        <Box sx={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          mb: useBrazilBand ? '4px' : '8px', px: `${sidePad}px`, pt: `${topPad}px`,
          boxSizing: 'border-box', flexShrink: 0,
        }}>
          <LogoThumb bg={bookmaker.logoBg} fg={bookmaker.logoFg} initials={bookmaker.initials} imageUrl={resolveLogoUrl(bookmaker, config)} size={logoSize} radius={6} bare />
          {/* textIndent balances the trailing letter-spacing after the last
              glyph (otherwise the text reads as left-shifted inside the pill).
              Asymmetric vertical padding (top > bottom) compensates for the
              empty descender area: uppercase glyphs occupy ~70% of the line
              box from the top, so equal padding makes the text read top-heavy. */}
          <Box sx={{
            padding: useBrazilBand ? '2px 6px 1px' : '3px 8px 1px', borderRadius: 999,
            bgcolor: woPillBg, color: woPillFg,
            fontSize: useBrazilBand ? 8 : 9, fontWeight: 800, lineHeight: 1,
            letterSpacing: '0.06em', textIndent: '0.06em',
            textTransform: 'uppercase', textAlign: 'center',
          }}>{woPillText}</Box>
        </Box>
        <Box sx={{
          flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center',
          alignItems: 'center', gap: `${gap}px`, textAlign: 'center',
          px: `${sidePad + 4}px`, minHeight: 0, boxSizing: 'border-box',
        }}>
          {wo.image && <Box component="img" src={wo.image} alt="" sx={{ maxHeight: imgMax, maxWidth: '100%', objectFit: 'contain', mb: '2px' }} />}
          <Box sx={{ fontSize: headFont, fontWeight: 800, lineHeight: 1.05, letterSpacing: '-0.02em' }}>{woHeadline}</Box>
          <Box sx={{ fontSize: subFont, opacity: 0.8, lineHeight: 1.25 }}>{woSubtext}</Box>
          <Box sx={{ fontSize: termsFont, opacity: 0.55, lineHeight: 1.2, mt: '2px' }}>{woTerms}</Box>
        </Box>
        <Box component="button" sx={{
          background: woCtaBg, color: woCtaFg,
          border: 'none', height: ctaH,
          position: 'absolute', left: sidePad, right: sidePad, bottom: ctaBottom, zIndex: 2,
          borderRadius: `${Math.min(radius, 6)}px`,
          fontSize: ctaFont, fontWeight: 700, cursor: 'pointer',
          fontFamily: 'inherit', letterSpacing: '0.01em',
        }}>{woCtaText}</Box>
        {renderInAdDots({ rowHeight: dotsRowH, dotSize: 4, absoluteBottom: dotsBottom })}
        {config.legal && config.legal.enabled && (
          useBrazilBand ? renderBrazilLegalBand(brazilBandH, 7, 11) : renderLegalStrip({
            left: 6, right: 6, bottom: 2, fontSize: 5.5, badgeSize: 11, logoH: 7,
            text: config.legal.text || '18+ · BeGambleAware.org',
          })
        )}
      </>,
      // No side pad on the wrap — sidePad is applied on rows / absolute CTA
      // (same as renderMPU) so the button lines up across carousel slides.
      `0px 0px ${bottomPad}px`,
      welcomeBg,
    );
  };

  const renderWelcomeInterstitial = () => {
    const vw = (pct) => Math.round(w * (pct / 100));
    // Same 2:3 design-scale as match slides so tall preview / phone slots
    // enlarge copy instead of leaving a sparse middle.
    const designScale = Math.max(0.85, Math.min(2.2, h / (w * 1.5)));
    const we = w * designScale;
    const vwe = (pct) => Math.round(we * (pct / 100));
    const vh = (pct) => Math.round(h * (pct / 100));
    const bottomPad = useBrazilBand ? brazilBandH : 48;
    const ctaH = Math.max(44, Math.min(vwe(10), vh(7.5)));
    const dotsH = Math.max(12, Math.min(vwe(2.8), vh(2.2)));
    const ctaBtn = (
      <Box component="button" sx={{
        background: woCtaBg, color: woCtaFg,
        border: 'none', width: '92%', height: ctaH, minHeight: 40,
        position: 'relative', flexShrink: 0,
        borderRadius: `${Math.max(8, vwe(1.2))}px`,
        fontSize: Math.max(14, Math.min(vwe(4.62), Math.round(ctaH * 0.38))),
        fontWeight: 800, cursor: 'pointer',
        fontFamily: 'inherit', letterSpacing: '0.01em',
        boxShadow: '0 2px 4px 0 rgba(0, 32, 27, 0.69)',
      }}>{woCtaText}</Box>
    );
    const dots = renderInAdDots({ rowHeight: dotsH, dotSize: Math.max(5, vwe(0.7)), mt: 0 });
    return wrap(
      <>
        <Box sx={{
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          mt: `${vwe(3)}px`, flexShrink: 0,
        }}>
          <LogoThumb bg={bookmaker.logoBg} fg={bookmaker.logoFg} initials={bookmaker.initials} imageUrl={resolveLogoUrl(bookmaker, config)} size={Math.min(Math.round(w * 0.48), 200)} height={Math.max(28, Math.min(Math.round(w * 0.07), 48))} radius={vw(2)} bare />
        </Box>
        <Box sx={{ display: 'flex', justifyContent: 'center', my: `${vwe(2.5)}px`, flexShrink: 0 }}>
          <Box sx={{
            padding: `${Math.max(4, vwe(1))}px ${Math.max(8, vwe(2.5))}px`, borderRadius: 999,
            bgcolor: woPillBg, color: woPillFg,
            fontSize: Math.max(10, vwe(2.5)), fontWeight: 800, letterSpacing: '0.08em', textIndent: '0.08em',
            textTransform: 'uppercase', textAlign: 'center',
          }}>{woPillText}</Box>
        </Box>
        <Box sx={{
          flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: `${Math.max(8, vwe(2))}px`,
          textAlign: 'center', minHeight: 0, px: `${vw(4)}px`,
        }}>
          {wo.image && (
            <Box sx={{ display: 'flex', justifyContent: 'center' }}>
              <Box component="img" src={wo.image} alt="" sx={{ maxHeight: Math.min(vwe(30), vh(22)), maxWidth: '100%', objectFit: 'contain' }} />
            </Box>
          )}
          <Box sx={{ fontSize: Math.max(18, Math.min(vwe(6.2), vh(4.2))), fontWeight: 800, lineHeight: 1.05, letterSpacing: '-0.03em' }}>{woHeadline}</Box>
          <Box sx={{ fontSize: Math.max(13, Math.min(vwe(4), vh(2.8))), opacity: 0.85, lineHeight: 1.25, fontWeight: 500 }}>{woSubtext}</Box>
        </Box>
        <Box sx={{
          flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%',
        }}>
          {dots}
          {ctaBtn}
          <Box sx={{ mt: `${vwe(2)}px`, fontSize: Math.max(10, vwe(2.5)), opacity: 0.55, textAlign: 'center', lineHeight: 1.3 }}>{woTerms}</Box>
        </Box>
        {useBrazilBand ? renderBrazilLegalBand(brazilBandH, vw(2.0), 31, 600) : (
          config.legal && config.legal.enabled ? renderLegalStrip({
            left: '1%', right: '1%', bottom: '0.5%',
            fontSize: vw(2.4), badgeSize: 31, logoH: 22, gap: '8px',
            text: config.legal.text || '18+ · BeGambleAware.org',
          }) : null
        )}
      </>,
      `0 2.5% ${bottomPad}px`,
      welcomeBg,
    );
  };

  if (isBanner) return showWelcome ? renderWelcomeBanner() : renderBanner();
  if (isInterstitial) return showWelcome ? renderWelcomeInterstitial() : renderInterstitial();
  // MPU: welcome is slide 0 inside PageCarouselViewport (smooth offer↔games).
  return renderMPU();
}
