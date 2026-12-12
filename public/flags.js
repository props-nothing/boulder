'use strict';

// Small drawn flags. Flag emoji do not render on Windows, so the game draws
// the simple striped ones itself and shows the two-letter code for the rest.
window.Flags = (() => {
  const H = (...c) => ({ t: 'h', c }); // horizontal stripes, top to bottom
  const V = (...c) => ({ t: 'v', c }); // vertical stripes, left to right
  const X = (bg, cross, inner) => ({ t: 'x', bg, cross, inner }); // Nordic cross
  const D = (bg, disc) => ({ t: 'd', bg, disc }); // a disc on a field

  const FLAGS = {
    NL: H('#AE1C28', '#FFFFFF', '#21468B'),
    DE: H('#000000', '#DD0000', '#FFCE00'),
    RU: H('#FFFFFF', '#0039A6', '#D52B1E'),
    LU: H('#ED2939', '#FFFFFF', '#00A1DE'),
    HU: H('#CE2939', '#FFFFFF', '#477050'),
    BG: H('#FFFFFF', '#00966E', '#D62612'),
    AT: H('#ED2939', '#FFFFFF', '#ED2939'),
    EE: H('#0072CE', '#000000', '#FFFFFF'),
    LT: H('#FDB913', '#006A44', '#C1272D'),
    LV: H('#9E3039', '#9E3039', '#FFFFFF', '#9E3039', '#9E3039'),
    AM: H('#D90012', '#0033A0', '#F2A800'),
    YE: H('#CE1126', '#FFFFFF', '#000000'),
    PL: H('#FFFFFF', '#DC143C'),
    UA: H('#0057B7', '#FFD700'),
    ID: H('#FF0000', '#FFFFFF'),
    MC: H('#CE1126', '#FFFFFF'),
    CO: H('#FCD116', '#FCD116', '#003893', '#CE1126'),
    AR: H('#74ACDF', '#FFFFFF', '#74ACDF'),
    IN: H('#FF9933', '#FFFFFF', '#138808'),
    ES: H('#AA151B', '#F1BF00', '#F1BF00', '#AA151B'),
    TH: H('#A51931', '#F4F5F8', '#2D2A4A', '#2D2A4A', '#F4F5F8', '#A51931'),
    FR: V('#0055A4', '#FFFFFF', '#EF4135'),
    IT: V('#009246', '#FFFFFF', '#CE2B37'),
    BE: V('#000000', '#FDDA24', '#EF3340'),
    IE: V('#169B62', '#FFFFFF', '#FF883E'),
    RO: V('#002B7F', '#FCD116', '#CE1126'),
    NG: V('#008751', '#FFFFFF', '#008751'),
    MX: V('#006847', '#FFFFFF', '#CE1126'),
    PE: V('#D91023', '#FFFFFF', '#D91023'),
    SE: X('#006AA7', '#FECC00'),
    DK: X('#C8102E', '#FFFFFF'),
    FI: X('#FFFFFF', '#003580'),
    NO: X('#BA0C2F', '#FFFFFF', '#00205B'),
    IS: X('#02529C', '#FFFFFF', '#DC1E35'),
    JP: D('#FFFFFF', '#BC002D'),
    BD: D('#006A4E', '#F42A41'),
  };

  const ISO = (
    'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
    'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
    'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
    'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT ' +
    'MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
    'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG ' +
    'UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'
  ).split(' ');

  const valid = (cc) => typeof cc === 'string' && /^[A-Z]{2}$/.test(cc);

  // Rectangles that make up a flag, in a w by h box.
  function parts(f, w, h) {
    const out = [];
    if (f.t === 'h') {
      const n = f.c.length;
      f.c.forEach((c, i) => out.push([c, 0, (h * i) / n, w, h / n + 0.3]));
    } else if (f.t === 'v') {
      const n = f.c.length;
      f.c.forEach((c, i) => out.push([c, (w * i) / n, 0, w / n + 0.3, h]));
    } else if (f.t === 'x') {
      out.push([f.bg, 0, 0, w, h]);
      out.push([f.cross, w * 0.28, 0, w * 0.2, h], [f.cross, 0, h * 0.36, w, h * 0.28]);
      if (f.inner) out.push([f.inner, w * 0.33, 0, w * 0.1, h], [f.inner, 0, h * 0.43, w, h * 0.14]);
    } else {
      out.push([f.bg, 0, 0, w, h]);
    }
    return out;
  }

  // Markup for the page. `cc` is checked first, so nothing unescaped gets in.
  function html(cc, w = 20, h = 14) {
    if (!valid(cc)) return '';
    const f = FLAGS[cc];
    if (!f) return `<span class="cc">${cc}</span>`;
    let body = parts(f, w, h)
      .map(([c, x, y, pw, ph]) => `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${pw.toFixed(2)}" height="${ph.toFixed(2)}" fill="${c}"/>`)
      .join('');
    if (f.t === 'd') body += `<circle cx="${w / 2}" cy="${h / 2}" r="${h * 0.3}" fill="${f.disc}"/>`;
    return `<svg class="flag" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">${body}</svg>`;
  }

  // The same flag on a canvas. Returns the width it used.
  function draw(ctx, cc, x, y, w, h) {
    if (!valid(cc)) return 0;
    const f = FLAGS[cc];
    ctx.save();
    if (!f) {
      ctx.fillStyle = '#0F1230';
      ctx.font = `700 ${Math.round(h * 1.15)}px sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(cc, x, y + h / 2 + 0.5);
      const used = ctx.measureText(cc).width;
      ctx.restore();
      return used;
    }
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    for (const [c, px, py, pw, ph] of parts(f, w, h)) {
      ctx.fillStyle = c;
      ctx.fillRect(x + px, y + py, pw, ph);
    }
    if (f.t === 'd') {
      ctx.fillStyle = f.disc;
      ctx.beginPath();
      ctx.arc(x + w / 2, y + h / 2, h * 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = '#0F1230';
    ctx.lineWidth = Math.max(1, h / 9);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
    return w;
  }

  return { ISO, valid, html, draw };
})();
