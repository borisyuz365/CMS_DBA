// CMS-only routes for Betting Promotion (BPMB) management.
// Runtime GET /api/bp lives in the bp-service microservice (public mobile endpoint).

const router = require('express').Router();
const countryCache = require('../services/countryCache');
const languageCache = require('../services/languageCache');
const networkCache = require('../services/networkCache');
const { notifyBpRuntimeInvalidate } = require('../services/bpRuntimeClient');
const { invalidateBpCache } = require('../services/cloudfront');
const { pool } = require('../db/mysql');

const FETCH_QUERY = `
  SELECT
    p.id, p.name, p.cid, p.platform, p.lid, p.lang, p.publisher, p.campaign, p.sov, p.active,
    p.page_bg_color,
    p.bg_type, p.bg_gradient_color1, p.bg_gradient_color2,
    p.bg_gradient_angle, p.bg_image_url,
    p.header_main_text,       p.header_main_color,
    p.header_secondary_text,  p.header_secondary_color,
    p.legal_enabled, p.legal_text, p.legal_color, p.legal_link,
    p.legal_reg_logo1_link, p.legal_reg_logo2_link,
    p.created_at, p.updated_at,
    b.position,       b.bmid,
    b.section_bg_color,
    b.title_text,     b.title_text_color,
    b.subtitle_text,  b.subtitle_text_color,
    b.cta_text,       b.cta_text_color, b.cta_button_color,
    b.gradient_color_1, b.gradient_color_2, b.gradient_angle,
    b.strip_color_1,
    b.logo_image_url, b.click_url
  FROM bp_promotions p
  LEFT JOIN bp_bookies b ON b.promotion_id = p.id
`;

function groupRows(rows) {
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.id)) {
      map.set(r.id, {
        id: r.id,
        name: r.name,
        cid: r.cid,
        platform: r.platform,
        lid: r.lid,
        lang: r.lang,
        publisher: r.publisher,
        campaign: r.campaign,
        sov: r.sov,
        active: !!r.active,
        pageBgColor:      r.page_bg_color,
        bgType:           r.bg_type || 'solid',
        bgGradientColor1: r.bg_gradient_color1,
        bgGradientColor2: r.bg_gradient_color2,
        bgGradientAngle:  r.bg_gradient_angle,
        bgImageUrl:       r.bg_image_url,
        header: {
          mainTitle:      { text: r.header_main_text,      color: r.header_main_color },
          secondaryTitle: { text: r.header_secondary_text, color: r.header_secondary_color },
        },
        legal: {
          enabled: !!r.legal_enabled,
          text:    r.legal_text  || '',
          color:   r.legal_color || '#ffffff',
          link:    r.legal_link  || '',
          regulatoryLogos: [
            { src: '/legal-logos/italia-gambling-full.png',  link: r.legal_reg_logo1_link || '' },
            { src: '/legal-logos/italia-gambling-gauge.png', link: r.legal_reg_logo2_link || '' },
          ],
        },
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        bookies: [],
      });
    }
    if (r.bmid != null) {
      map.get(r.id).bookies.push({
        position:       r.position,
        bmid:           r.bmid,
        titleText:      r.title_text,
        titleTextColor: r.title_text_color,
        subtitleText:      r.subtitle_text,
        subtitleTextColor: r.subtitle_text_color || null,
        ctaText:        r.cta_text,
        ctaTextColor:   r.cta_text_color,
        ctaButtonColor: r.cta_button_color || '#2196FF',
        gradientColor1: r.gradient_color_1
          || (r.strip_color_1 && String(r.strip_color_1).toUpperCase() !== '#000000' ? r.strip_color_1 : null),
        gradientColor2: r.gradient_color_2 || null,
        gradientAngle:  r.gradient_angle != null ? Number(r.gradient_angle) : 180,
        logoImageUrl:   r.logo_image_url,
        clickUrl:       r.click_url,
      });
    }
  }
  return [...map.values()];
}

function promoParams(body) {
  const h = body.header || {};
  const l = body.legal  || {};
  return [
    body.name,
    body.cid       != null ? Number(body.cid) : null,
    body.platform  || 'All',
    body.lid       != null ? Number(body.lid) : null,
    body.lang      != null && body.lang !== '' ? Number(body.lang) : null,
    body.publisher != null && String(body.publisher).trim() !== '' ? String(body.publisher).trim() : null,
    body.campaign?.trim() || null,
    body.sov       != null ? Number(body.sov) : 100,
    body.pageBgColor || '#000000',
    body.bgType || 'solid',
    body.bgGradientColor1 || null,
    body.bgGradientColor2 || null,
    body.bgGradientAngle != null ? Number(body.bgGradientAngle) : 135,
    body.bgImageUrl || null,
    h.mainTitle?.text      || '',
    h.mainTitle?.color     || '#ffffff',
    h.secondaryTitle?.text || '',
    h.secondaryTitle?.color|| '#ffffff',
    l.enabled ? 1 : 0,
    l.text  || null,
    l.color || null,
    l.link  || null,
    l.regulatoryLogos?.[0]?.link || null,
    l.regulatoryLogos?.[1]?.link || null,
    body.active !== false ? 1 : 0,
  ];
}

const {
  toHexColor, toHexColorOrNull, darkenHex, CARD_GRADIENT_ANGLE,
} = require('../services/bp/formatRuntime');

async function insertBookies(conn, promotionId, bookies) {
  if (!Array.isArray(bookies) || bookies.length === 0) return;
  // CMS has MSSQL — persist the bookmaker primary as the gradient top when the editor left it blank.
  let brandCache = null;
  try {
    brandCache = require('../services/bookmakerBrandCache');
  } catch {
    brandCache = null;
  }
  const values = bookies.map((b) => {
    let top = toHexColorOrNull(b.gradientColor1);
    if (!top) {
      const legacy = toHexColorOrNull(b.stripColor || b.stripColors?.[0] || null);
      if (legacy && legacy !== '#000000') top = legacy;
    }
    if (!top && brandCache && b.bmid != null) {
      top = brandCache.brandColor(b.bmid);
    }
    const bottom = toHexColorOrNull(b.gradientColor2) || (top ? darkenHex(top) : null);
    const angleRaw = Number(b.gradientAngle);
    const angle = Number.isFinite(angleRaw) ? angleRaw : CARD_GRADIENT_ANGLE;
    return [
      promotionId,
      b.position,
      b.bmid,
      b.titleText       || '',
      toHexColor(b.titleTextColor) || '#ffffff',
      b.subtitleText    || null,
      toHexColorOrNull(b.subtitleTextColor),
      b.ctaText         || '',
      toHexColor(b.ctaTextColor) || '#ffffff',
      toHexColor(b.ctaButtonColor) || '#2196FF',
      top,
      bottom,
      angle,
      (b.logoImageUrl || '').trim() || null,
      b.clickUrl        || '',
    ];
  });
  await conn.query(
    `INSERT INTO bp_bookies
       (promotion_id, position, bmid,
        title_text, title_text_color, subtitle_text, subtitle_text_color,
        cta_text, cta_text_color, cta_button_color,
        gradient_color_1, gradient_color_2, gradient_angle,
        logo_image_url, click_url)
     VALUES ?`,
    [values]
  );
}

async function afterPromotionMutation() {
  notifyBpRuntimeInvalidate();
  invalidateBpCache().catch((err) => console.warn('[cloudfront] invalidation failed:', err.message));
}

/**
 * @openapi
 * /api/bp/countries:
 *   get:
 *     tags: [Promotions]
 *     summary: List countries for the Geo picker
 *     description: >
 *       { id, name } pairs sourced from the production T_COUNTRIES table
 *       (MSSQL SportifierDB) — the same real CIDs used by Targeting.uc.
 *     responses:
 *       200:
 *         description: Countries, sorted by name
 */
router.get('/countries', (req, res) => {
  res.json(countryCache.listCountries());
});

/**
 * @openapi
 * /api/bp/languages:
 *   get:
 *     tags: [Promotions]
 *     summary: List UI languages for the Language picker
 *     description: >
 *       { id, name } pairs sourced from production T_LANGUAGES (MSSQL SportifierDB),
 *       filtered to UI languages (LANG_TYPE = 1). Same LANGUAGE_ID values used by
 *       mobile targeting — not the local languages.json ID space.
 *     responses:
 *       200:
 *         description: UI languages, sorted by name
 */
router.get('/languages', (req, res) => {
  res.json(languageCache.listLanguages());
});

/**
 * @openapi
 * /api/bp/networks:
 *   get:
 *     tags: [Promotions]
 *     summary: List attribution networks for the Publisher picker
 *     description: >
 *       { id, name } pairs sourced from production T_PUBLISHERS (MSSQL SportifierDB).
 *       `name` is ALIAS_NAME — the same string the mobile API sends as the `publisher`
 *       query param (the network the user came from).
 *     responses:
 *       200:
 *         description: Active networks, sorted by name
 */
router.get('/networks', (req, res) => {
  res.json(networkCache.listNetworks());
});

/**
 * @openapi
 * /api/bp/promotions:
 *   get:
 *     tags: [Promotions]
 *     summary: List all promotions
 *   post:
 *     tags: [Promotions]
 *     summary: Create a promotion
 *     description: >
 *       Persists to MySQL, notifies the public BP runtime service to reload its cache,
 *       and triggers CloudFront invalidation of /api/bp* on the public distribution.
 */
router.get('/promotions', async (req, res, next) => {
  try {
    const [rows] = await pool.query(`${FETCH_QUERY} ORDER BY p.id DESC, b.position`);
    res.json(groupRows(rows));
  } catch (err) { next(err); }
});

router.get('/promotions/:id', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      `${FETCH_QUERY} WHERE p.id = ? ORDER BY b.position`,
      [req.params.id]
    );
    const list = groupRows(rows);
    if (!list.length) return res.status(404).json({ error: 'Not found' });
    res.json(list[0]);
  } catch (err) { next(err); }
});

router.post('/promotions', async (req, res, next) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [result] = await conn.query(
      `INSERT INTO bp_promotions
         (name, cid, platform, lid, lang, publisher, campaign, sov, page_bg_color,
          bg_type, bg_gradient_color1, bg_gradient_color2, bg_gradient_angle, bg_image_url,
          header_main_text, header_main_color,
          header_secondary_text, header_secondary_color,
          legal_enabled, legal_text, legal_color, legal_link,
          legal_reg_logo1_link, legal_reg_logo2_link, active)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      promoParams(req.body)
    );
    await insertBookies(conn, result.insertId, req.body.bookies);
    await conn.commit();
    await afterPromotionMutation();
    const [rows] = await pool.query(`${FETCH_QUERY} WHERE p.id = ? ORDER BY b.position`, [result.insertId]);
    res.status(201).json(groupRows(rows)[0]);
  } catch (err) { await conn.rollback(); next(err); }
  finally { conn.release(); }
});

router.put('/promotions/:id', async (req, res, next) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [check] = await conn.query('SELECT id FROM bp_promotions WHERE id = ?', [req.params.id]);
    if (!check.length) { await conn.rollback(); return res.status(404).json({ error: 'Not found' }); }
    await conn.query(
      `UPDATE bp_promotions SET
         name=?, cid=?, platform=?, lid=?, lang=?, publisher=?, campaign=?, sov=?, page_bg_color=?,
         bg_type=?, bg_gradient_color1=?, bg_gradient_color2=?, bg_gradient_angle=?, bg_image_url=?,
         header_main_text=?, header_main_color=?,
         header_secondary_text=?, header_secondary_color=?,
         legal_enabled=?, legal_text=?, legal_color=?, legal_link=?,
         legal_reg_logo1_link=?, legal_reg_logo2_link=?, active=?
       WHERE id=?`,
      [...promoParams(req.body), req.params.id]
    );
    await conn.query('DELETE FROM bp_bookies WHERE promotion_id = ?', [req.params.id]);
    await insertBookies(conn, req.params.id, req.body.bookies);
    await conn.commit();
    await afterPromotionMutation();
    const [rows] = await pool.query(`${FETCH_QUERY} WHERE p.id = ? ORDER BY b.position`, [req.params.id]);
    res.json(groupRows(rows)[0]);
  } catch (err) { await conn.rollback(); next(err); }
  finally { conn.release(); }
});

router.delete('/promotions/:id', async (req, res, next) => {
  try {
    const [result] = await pool.query('DELETE FROM bp_promotions WHERE id = ?', [req.params.id]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Not found' });
    await afterPromotionMutation();
    res.json({ success: true });
  } catch (err) { next(err); }
});

// One-shot: widen publisher column to VARCHAR (if still INT) and remap legacy
// numeric publisher IDs → T_PUBLISHERS.ALIAS_NAME strings. Safe to re-run.
router.post('/migrate-publisher-ids', async (req, res, next) => {
  try {
    const [cols] = await pool.query(
      `SELECT DATA_TYPE AS dataType
         FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'bp_promotions'
          AND COLUMN_NAME = 'publisher'`
    );
    let columnMigrated = false;
    if (cols[0]?.dataType === 'int') {
      await pool.query(
        'ALTER TABLE bp_promotions MODIFY COLUMN publisher VARCHAR(255) DEFAULT NULL'
      );
      columnMigrated = true;
    }

    const [rows] = await pool.query(
      'SELECT id, publisher FROM bp_promotions WHERE publisher IS NOT NULL'
    );
    let updated = 0;
    const details = [];
    for (const row of rows) {
      const raw = String(row.publisher).trim();
      if (!/^\d+$/.test(raw)) continue;
      const name = networkCache.nameById(raw);
      if (!name) {
        details.push({ id: row.id, from: raw, to: null, skipped: true });
        continue;
      }
      if (name === raw) continue;
      await pool.query('UPDATE bp_promotions SET publisher = ? WHERE id = ?', [name, row.id]);
      updated += 1;
      details.push({ id: row.id, from: raw, to: name });
    }
    if (columnMigrated || updated > 0) await afterPromotionMutation();
    res.json({ ok: true, columnMigrated, updated, details });
  } catch (err) { next(err); }
});

// One-shot: remap legacy languages.json IDs → production T_LANGUAGES IDs on
// bp_promotions.lang. Safe to re-run (no-ops once values are already new).
// Map: Spanish 5→29, Italian 8→12, Portuguese BR 9→31. 1/7 unchanged.
router.post('/migrate-lang-ids', async (req, res, next) => {
  const MAP = { 5: 29, 8: 12, 9: 31 };
  try {
    const details = [];
    let total = 0;
    for (const [from, to] of Object.entries(MAP)) {
      const [result] = await pool.query(
        'UPDATE bp_promotions SET lang = ? WHERE lang = ?',
        [to, Number(from)],
      );
      const n = result.affectedRows || 0;
      total += n;
      details.push({ from: Number(from), to, updated: n });
    }
    if (total > 0) await afterPromotionMutation();
    res.json({ ok: true, migrated: total, details });
  } catch (err) { next(err); }
});

// One-shot: normalise bookie colour columns to #RRGGBB hex and clear junk
// strip defaults (#000000) so runtime can fall back to bookmaker primary colour.
// Safe to re-run.
router.post('/migrate-colors', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, title_text_color, subtitle_text_color, cta_text_color,
              section_bg_color, strip_color_1, strip_color_2
         FROM bp_bookies`
    );
    let updated = 0;
    let stripsCleared = 0;
    for (const r of rows) {
      const next = {
        title_text_color:    toHexColor(r.title_text_color) || r.title_text_color,
        subtitle_text_color: toHexColorOrNull(r.subtitle_text_color),
        cta_text_color:      toHexColor(r.cta_text_color) || r.cta_text_color,
        section_bg_color:    toHexColor(r.section_bg_color) || r.section_bg_color,
        strip_color_1:       toHexColorOrNull(r.strip_color_1),
        strip_color_2:       null,
      };
      // Treat pure black strip as the old dual-colour default junk, not an override.
      if (next.strip_color_1 === '#000000') {
        next.strip_color_1 = null;
        stripsCleared += 1;
      }
      const changed =
        next.title_text_color !== r.title_text_color
        || next.subtitle_text_color !== r.subtitle_text_color
        || next.cta_text_color !== r.cta_text_color
        || next.section_bg_color !== r.section_bg_color
        || next.strip_color_1 !== r.strip_color_1
        || r.strip_color_2 != null;
      if (!changed) continue;
      await pool.query(
        `UPDATE bp_bookies SET
           title_text_color = ?, subtitle_text_color = ?, cta_text_color = ?,
           section_bg_color = ?, strip_color_1 = ?, strip_color_2 = ?
         WHERE id = ?`,
        [
          next.title_text_color, next.subtitle_text_color, next.cta_text_color,
          next.section_bg_color, next.strip_color_1, next.strip_color_2, r.id,
        ],
      );
      updated += 1;
    }
    if (updated > 0) await afterPromotionMutation();
    res.json({ ok: true, updated, stripsCleared });
  } catch (err) { next(err); }
});

module.exports = router;
