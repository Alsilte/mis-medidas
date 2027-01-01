// Cálculos, feedback e informe para Gemini. Sin DOM: se puede probar con Node.
(function (root) {
  const SITES = {
    hombre: ['pecho', 'abdomen', 'muslo'],
    mujer: ['triceps', 'suprailiaco', 'muslo'],
  };
  const SITE_NAME = {
    pecho: 'Pecho', abdomen: 'Abdomen', muslo: 'Muslo',
    triceps: 'Tríceps', suprailiaco: 'Suprailíaco (cadera)',
  };
  const METHOD_NAME = { pinza: 'pinza de pliegues', cinta: 'cinta métrica', bascula: 'báscula u otro aparato' };
  const GOAL_NAME = { perder: 'perder grasa', ganar: 'ganar músculo', recomponer: 'perder grasa y ganar músculo a la vez', mantener: 'mantenerme' };
  const TAPE = [
    ['neck', 'Cuello'], ['back', 'Espalda'], ['chest', 'Pecho'], ['waist', 'Cintura'], ['hip', 'Cadera'],
    ['arm', 'Brazo'], ['thigh', 'Muslo'], ['calf', 'Gemelo'],
  ];

  const isNum = v => typeof v === 'number' && isFinite(v);
  const fmt = (v, d = 1) => v.toLocaleString('es-ES', { minimumFractionDigits: 0, maximumFractionDigits: d });
  const signed = (v, d = 1) => {
    const r = Number(v.toFixed(d));
    return (r > 0 ? '+' : r < 0 ? '−' : '') + fmt(Math.abs(r), d);
  };
  const toDay = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
  const daysBetween = (a, b) => toDay(b) - toDay(a);
  const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const dateText = (s, year) => {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) });
  };
  const span = days => days < 14 ? `${days} ${days === 1 ? 'día' : 'días'}` : days < 120 ? `${Math.round(days / 7)} semanas`
    : days < 700 ? `${Math.round(days / 30.44)} meses` : `${fmt(days / 365.25)} años`;

  const ageAt = (p, date) => Number(date.slice(0, 4)) - p.birth;
  const mean = a => { const v = (a || []).filter(isNum); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : null; };

  // Jackson y Pollock, 3 pliegues (mm) + Siri
  function fatFolds(p, folds, date) {
    const m = SITES[p.sex].map(s => mean((folds || {})[s]));
    if (m.some(v => v === null)) return null;
    const s = m[0] + m[1] + m[2], age = ageAt(p, date);
    const bd = p.sex === 'hombre'
      ? 1.10938 - 0.0008267 * s + 0.0000016 * s * s - 0.0002574 * age
      : 1.0994921 - 0.0009929 * s + 0.0000023 * s * s - 0.0001392 * age;
    return sane(495 / bd - 450);
  }

  // Método de la Marina de EE. UU. (cm)
  function fatTape(p, e) {
    const { neck, waist, hip } = e, L = Math.log10;
    if (!isNum(neck) || !isNum(waist)) return null;
    if (p.sex === 'hombre') {
      if (waist <= neck) return null;
      return sane(495 / (1.0324 - 0.19077 * L(waist - neck) + 0.15456 * L(p.height)) - 450);
    }
    if (!isNum(hip) || waist + hip <= neck) return null;
    return sane(495 / (1.29579 - 0.35004 * L(waist + hip - neck) + 0.221 * L(p.height)) - 450);
  }
  const sane = v => isFinite(v) && v > 1 && v < 70 ? v : null;

  function fatOf(p, e) {
    if (!p) return null;
    if (e.fatMethod === 'pinza') return fatFolds(p, e.folds, e.date);
    if (e.fatMethod === 'cinta') return fatTape(p, e);
    if (e.fatMethod === 'bascula') return isNum(e.fatManual) ? e.fatManual : null;
    return null;
  }

  // Añade a cada medición lo que se calcula a partir de ella
  function derive(p, entries) {
    return entries.slice()
      .sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id)
      .map(e => {
        const fat = fatOf(p, e), w = isNum(e.weight) ? e.weight : null;
        return {
          ...e, fat,
          fatKg: fat !== null && w ? w * fat / 100 : null,
          lean: fat !== null && w ? w * (1 - fat / 100) : null,
          bmi: p && w ? w / (p.height / 100) ** 2 : null,
        };
      });
  }

  // Lo único que ve la app de dieta: el peso de los últimos meses y la última grasa medida
  function forDiet(rows, now = today()) {
    const since = new Date((toDay(now) - 120) * 864e5).toISOString().slice(0, 10);
    const near = rows.filter(e => e.date >= since && e.date <= now), r1 = v => Math.round(v * 10) / 10;
    const fat = near.filter(e => isNum(e.fat)).pop(), kg = new Map(near.filter(e => isNum(e.weight)).map(e => [e.date, r1(e.weight)]));
    return { desde: since, pesos: [...kg].map(([fecha, v]) => ({ fecha, kg: v })), grasa: fat ? { fecha: fat.date, pct: r1(fat.fat) } : null };
  }

  // La grasa solo se compara entre mediciones hechas con el mismo método
  function series(rows, key) {
    let r = rows.filter(e => isNum(e[key]));
    if (key === 'fat' || key === 'lean' || key === 'fatKg') {
      const last = r[r.length - 1];
      if (last) r = r.filter(e => e.fatMethod === last.fatMethod);
    }
    return r;
  }

  // Con más de cuatro meses entre medidas no se habla de ritmo: ese hueco no dice nada de lo que haces ahora
  // Ritmo semanal de peso: compara con la medición más reciente hecha al menos 14 días antes (o 7, si no hay)
  function weightRate(rows) {
    const w = series(rows, 'weight'), last = w[w.length - 1];
    if (!last) return null;
    const older = n => w.filter(e => daysBetween(e.date, last.date) >= n).pop();
    const ref = older(14) || older(7);
    if (!ref) return null;
    const days = daysBetween(ref.date, last.date), kg = last.weight - ref.weight;
    if (days > 120) return null;
    return { from: ref.date, days, kg, perWeek: kg / (days / 7), pct: kg / ref.weight * 100 / (days / 7) };
  }

  function feedback(p, rows, now = today()) {
    const out = [], add = (tone, title, text) => out.push({ tone, title, text });
    if (!rows.length) return out;
    const last = rows[rows.length - 1], prev = rows[rows.length - 2];

    if (ageAt(p, last.date) < 18) {
      add('info', 'Estas fórmulas son para adultos', 'Con menos de 18 años el cuerpo sigue creciendo y los porcentajes de esta app no son fiables. Usa la app como diario y consulta los objetivos con tu médico.');
      return out;
    }
    const w = series(rows, 'weight'), f = series(rows, 'fat'), c = series(rows, 'waist');

    if (rows.length === 1) add('info', 'Ya tienes tu punto de partida', 'Repite la medición dentro de una o dos semanas, a la misma hora y en las mismas condiciones. Con dos mediciones empieza la comparación.');

    if (prev && isNum(prev.weight) && isNum(last.weight)) {
      const d = daysBetween(prev.date, last.date), pct = Math.abs(last.weight - prev.weight) / prev.weight * 100;
      if (d <= 3 && pct > 4) add('ojo', 'Revisa el último peso', `Cambia ${signed(last.weight - prev.weight)} kg en ${d ? span(d) : 'el mismo día'}. Suele ser un error al apuntar o agua, no grasa.`);
    }

    // Con valores ya bajos no se aconseja seguir bajando
    const fatNow = f.length ? f[f.length - 1].fat : null, lowFat = p.sex === 'hombre' ? 8 : 16;
    const bmi = w.length ? w[w.length - 1].bmi : null;
    const low = (fatNow !== null && fatNow < lowFat) || (bmi !== null && bmi < 18.5);
    if (low) add('ojo', 'No bajes más por tu cuenta', 'Tu peso o tu grasa ya están en valores bajos. Seguir bajando puede afectar a las hormonas, al descanso y a la salud. Háblalo con un médico o dietista.');

    const rate = low && p.goal !== 'ganar' ? null : weightRate(rows);
    // La cintura se compara en el mismo periodo que el peso
    const c0 = rate && c.filter(e => e.date <= rate.from).pop(), c1 = c[c.length - 1];
    const waistDelta = c0 && c1 !== c0 ? c1.waist - c0.waist : null;
    if (rate) {
      const r = rate.pct, txt = `${signed(rate.perWeek, 2)} kg por semana (${signed(r, 2)} % de tu peso)`;
      if (p.goal === 'perder') {
        if (r < -1) add('ojo', 'Estás bajando muy rápido', `Vas a ${txt}. Por encima del 1 % semanal es más fácil perder músculo. Come algo más y mantén la proteína y la fuerza.`);
        else if (r <= -0.25) add('bien', 'Buen ritmo de bajada', `Vas a ${txt}, dentro de lo recomendable para perder grasa conservando músculo.`);
        else if (r <= 0.15) {
          if (waistDelta !== null && waistDelta <= -1) add('bien', 'El peso no se mueve, la cintura sí', `Has perdido ${fmt(-waistDelta)} cm de cintura en ${span(rate.days)} con el peso casi estable. Es buena señal: probablemente bajas grasa y mantienes músculo.`);
          else add('info', 'Peso estable', `Vas a ${txt}. Si llevas así tres semanas o más, recorta un poco la comida o camina más cada día.`);
        } else add('ojo', 'El peso sube', `Vas a ${txt} y tu objetivo es perder grasa. Mira si han cambiado las comidas del fin de semana, el picoteo o el descanso.`);
      } else if (p.goal === 'ganar') {
        if (r > 0.5) add('ojo', 'Subes muy rápido', `Vas a ${txt}. Por encima del 0,5 % semanal, buena parte de lo que ganas suele ser grasa.`);
        else if (r >= 0.1) add('bien', 'Buen ritmo de subida', `Vas a ${txt}, un ritmo adecuado para ganar músculo sin mucha grasa.`);
        else add('info', 'Te falta comida para crecer', `Vas a ${txt}. Para ganar músculo suele hacer falta subir entre un 0,1 % y un 0,5 % por semana.`);
      } else if (Math.abs(r) <= 0.3) add('bien', 'Peso estable, como buscas', `Vas a ${txt}. Fíjate más en la cintura y en la grasa que en la báscula.`);
      else add('info', 'El peso se está moviendo', `Vas a ${txt}. Para tu objetivo conviene que cambie poco.`);

      if (isNum(p.goalWeight) && w.length) {
        const left = p.goalWeight - w[w.length - 1].weight;
        if (Math.abs(left) >= 0.3 && Math.sign(left) === Math.sign(rate.perWeek) && Math.abs(rate.perWeek) >= 0.1) {
          const weeks = Math.round(left / rate.perWeek);
          if (weeks >= 1 && weeks <= 104) add('info', `Te quedan ${fmt(Math.abs(left))} kg`, `Al ritmo actual llegarías a ${fmt(p.goalWeight)} kg en unas ${weeks} ${weeks === 1 ? 'semana' : 'semanas'}. El ritmo suele frenarse, así que tómalo como orientación.`);
        }
      }
    }

    if (f.length > 1) {
      const a = f[0], b = f[f.length - 1], d = b.fat - a.fat, days = daysBetween(a.date, b.date);
      if (Math.abs(d) < 1) add('info', 'Grasa: sin cambio claro', `${signed(d)} puntos en ${span(days)}. Un cambio menor de 1 punto entra en el margen de error de la medida.`);
      else if (d < 0) add('bien', `Grasa: ${signed(d)} puntos`, `Pasas del ${fmt(a.fat)} % al ${fmt(b.fat)} % en ${span(days)}, con el mismo método (${METHOD_NAME[b.fatMethod]}).`);
      else add(p.goal === 'ganar' ? 'info' : 'ojo', `Grasa: ${signed(d)} puntos`, `Pasas del ${fmt(a.fat)} % al ${fmt(b.fat)} % en ${span(days)}. Antes de cambiar nada, repite la medida otro día para confirmarlo.`);

      if (a.lean !== null && b.lean !== null) {
        const dw = b.weight - a.weight, dl = b.lean - a.lean;
        if (dw <= -1.5 && dl / dw > 0.4) add('ojo', 'Puede que pierdas músculo', `De ${fmt(-dw)} kg perdidos, unos ${fmt(-dl)} kg serían masa magra (músculo y agua). Prioriza fuerza y proteína, y no recortes más la comida.`);
        else if (dl >= 0.5) add('bien', 'Tu masa magra sube', `${signed(dl)} kg estimados sin contar la grasa. Es una estimación, pero va en buena dirección.`);
      }
    }
    if (rows.some(e => e.fat !== null && last.fat !== null && e.fatMethod !== last.fatMethod))
      add('info', 'Has usado varios métodos para la grasa', 'Cada método da un número distinto, así que solo comparo las mediciones hechas con el último. Quédate siempre con el mismo.');

    if (c.length) {
      const r = c[c.length - 1].waist / p.height;
      const t = `Tu cintura es el ${fmt(r * 100, 0)} % de tu altura.`;
      if (r >= 0.6) add('ojo', 'Cintura alta para tu altura', `${t} A partir del 60 % el riesgo para la salud es mayor: coméntalo con tu médico. Lo recomendable es menos del 50 %.`);
      else if (r >= 0.5) add('info', 'Cintura por encima de la mitad de tu altura', `${t} Lo recomendable es menos del 50 %, que en tu caso son ${fmt(p.height / 2)} cm.`);
      else if (r >= 0.4) add('bien', 'Cintura en buen rango', `${t} Por debajo del 50 % es lo recomendable.`);
    }

    const ago = daysBetween(last.date, now);
    if (ago > 21) add('info', 'Toca volver a medirte', `Tu última medición es de hace ${span(ago)}.`);

    const order = { ojo: 0, bien: 1, info: 2 };
    return out.sort((x, y) => order[x.tone] - order[y.tone]);
  }

  function headline(p, rows) {
    if (!rows.length) return 'Aún no hay mediciones';
    const w = series(rows, 'weight');
    if (w.length > 1) {
      const a = w[0], b = w[w.length - 1], d = b.weight - a.weight, t = span(daysBetween(a.date, b.date));
      if (Math.abs(d) < 0.3) return `Mismo peso que hace ${t}`;
      return `${fmt(Math.abs(d))} kg ${d < 0 ? 'menos' : 'más'} en ${t}`;
    }
    return 'Tu punto de partida';
  }

  // Rango sano de grasa por edad (Gallagher y otros, 2000)
  function fatRange(p, date) {
    const a = ageAt(p, date), i = a < 40 ? 0 : a < 60 ? 1 : 2;
    return (p.sex === 'hombre' ? [[8, 20], [11, 22], [13, 25]] : [[21, 33], [23, 34], [24, 36]])[i];
  }
  const latest = (rows, k) => { const s = series(rows, k); return s.length ? s[s.length - 1] : null; };

  // Metabolismo basal: Katch-McArdle si se conoce la masa magra de ese día, Mifflin-St Jeor si no
  function energy(p, rows) {
    const e = latest(rows, 'weight');
    if (!e || ageAt(p, e.date) < 18) return null;
    const bmr = e.lean !== null ? 370 + 21.6 * e.lean
      : 10 * e.weight + 6.25 * p.height - 5 * ageAt(p, e.date) + (p.sex === 'hombre' ? 5 : -161);
    const t = p.train || 0, factor = t < 1 ? 1.2 : t < 3 ? 1.375 : t < 6 ? 1.55 : 1.725;
    return { bmr: Math.round(bmr), day: Math.round(bmr * factor / 10) * 10 };
  }

  const LEVELS = {
    fat: (v, [a, b]) => v < a ? ['Baja', 'warn'] : v < b ? ['Saludable', 'good'] : v < b + 5 ? ['Algo alta', 'warn'] : ['Alta', 'high'],
    bmi: v => v < 18.5 ? ['Bajo', 'warn'] : v < 25 ? ['Saludable', 'good'] : v < 30 ? ['Algo alto', 'warn'] : ['Alto', 'high'],
    waist: v => v < 40 ? ['Baja', 'warn'] : v < 50 ? ['Saludable', 'good'] : v < 60 ? ['Algo alta', 'warn'] : ['Alta', 'high'],
  };
  function indicators(p, rows) {
    const out = [], last = rows[rows.length - 1];
    if (!last || ageAt(p, last.date) < 18) return out;
    const add = (name, value, [status, tone], v, lo, hi, a, b) => {
      const pos = x => Math.min(Math.max((x - lo) / (hi - lo) * 100, 3), 100);
      out.push({ name, value, status, tone, pos: pos(v), zone: [pos(a), pos(b)] });
    };
    const w = latest(rows, 'waist'), m = latest(rows, 'bmi'), f = latest(rows, 'fat'), r = weightRate(rows);
    if (w) { const v = w.waist / p.height * 100; add('cintura respecto a tu altura', fmt(v, 0) + ' %', LEVELS.waist(v), v, 25, 75, 40, 50); }
    if (m) add('IMC', fmt(m.bmi), LEVELS.bmi(m.bmi), m.bmi, 12, 40, 18.5, 25);
    if (f) { const z = fatRange(p, f.date); add('grasa corporal', fmt(f.fat) + ' %', LEVELS.fat(f.fat, z), f.fat, 0, 45, ...z); }
    if (r) {
      const [a, b] = { perder: [-1, -0.25], ganar: [0.1, 0.5], recomponer: [-0.3, 0.3], mantener: [-0.3, 0.3] }[p.goal];
      add('cambio de peso por semana', signed(r.pct, 2) + ' %', r.pct < a ? [p.goal === 'ganar' ? 'Lento' : 'Baja rápido', 'warn'] : r.pct > b ? [p.goal === 'perder' && r.pct <= 0.15 ? 'Lento' : 'Sube rápido', 'warn'] : ['Buen ritmo', 'good'], r.pct, -1.5, 1.5, a, b);
    }
    return out;
  }

  const ASKS = {
    general: ['Valoración general', 'Valora mi progreso: qué va bien, qué va mal y cuáles son las 3 cosas que más me conviene hacer las próximas 2 semanas.'],
    comida: ['Comida', 'Dime cómo ajustar mi alimentación para mi objetivo: calorías aproximadas, proteína al día y un ejemplo de día de comidas normales.'],
    entreno: ['Entreno', 'Dime cómo ajustar mi entrenamiento para mi objetivo, con una propuesta de semana según los días que entreno.'],
    estanco: ['Estoy estancado', 'Creo que estoy estancado. Mira los datos, dime si es verdad y qué cambiarías primero.'],
  };

  function report(p, rows, ask = 'general', own = '') {
    const L = [], last = rows[rows.length - 1], age = last ? ageAt(p, last.date) : new Date().getFullYear() - p.birth;
    L.push('Actúa como entrenador personal y dietista. Abajo tienes mis medidas y mi progreso.', '');
    L.push('LO QUE TE PIDO', ASKS[ask][1]);
    if (own.trim()) L.push('Además: ' + own.trim());
    L.push('Responde en español, claro y sin rodeos. No inventes datos que no estén aquí; si te falta algo importante, pregúntamelo. Si ves algo preocupante para la salud, dímelo.', '');
    L.push('SOBRE MÍ');
    L.push(`- ${p.sex === 'hombre' ? 'Hombre' : 'Mujer'}, ${age} años, ${fmt(p.height)} cm`);
    L.push(`- Objetivo: ${GOAL_NAME[p.goal]}`);
    if (isNum(p.goalWeight)) L.push(`- Peso objetivo: ${fmt(p.goalWeight)} kg`);
    if (isNum(p.goalFat)) L.push(`- Grasa objetivo: ${fmt(p.goalFat)} %`);
    if (isNum(p.train)) L.push(`- Entreno ${p.train} ${p.train === 1 ? 'día' : 'días'} por semana`);
    if (p.about && p.about.trim()) L.push(`- Más sobre mí: ${p.about.trim()}`);
    if (age < 18) L.push('- Soy menor de edad: no me propongas déficit de calorías ni bajar de peso sin un médico.');
    if (!last) return L.join('\n');

    L.push('', `ÚLTIMA MEDICIÓN (${dateText(last.date, true)})`);
    if (isNum(last.weight)) L.push(`- Peso: ${fmt(last.weight, 2)} kg (IMC ${fmt(last.bmi)})`);
    if (last.fat !== null) {
      L.push(`- Grasa corporal: ${fmt(last.fat)} %, medida con ${METHOD_NAME[last.fatMethod]}`);
      if (last.fatMethod === 'pinza') L.push(`  Pliegues: ${SITES[p.sex].map(s => `${SITE_NAME[s].toLowerCase()} ${fmt(mean(last.folds[s]))} mm`).join(', ')} (Jackson-Pollock de 3 pliegues y Siri)`);
      if (last.fatMethod === 'cinta') L.push('  Calculada con el método de la Marina de EE. UU.');
      if (last.lean !== null) L.push(`- Masa grasa: ${fmt(last.fatKg)} kg. Masa magra: ${fmt(last.lean)} kg`);
    }
    const lf = latest(rows, 'fat');
    if (last.fat === null && lf) L.push(`- Grasa corporal: ${fmt(lf.fat)} %, medida el ${dateText(lf.date, true)} con ${METHOD_NAME[lf.fatMethod]}`);
    const en = energy(p, rows);
    if (en) L.push(`- Estimación de energía: metabolismo basal ${en.bmr} kcal al día, unas ${en.day} kcal al día para mantener el peso`);
    const t = TAPE.filter(([k]) => isNum(last[k]));
    if (t.length) L.push(`- Contornos: ${t.map(([k, n]) => `${n.toLowerCase()} ${fmt(last[k])} cm`).join(', ')}`);

    if (rows.length > 1) {
      const lines = [['weight', 'Peso', 'kg'], ['fat', 'Grasa', 'puntos'], ['lean', 'Masa magra', 'kg'], ...TAPE.map(([k, n]) => [k, n, 'cm'])]
        .map(([k, n, u]) => {
          const s = series(rows, k);
          if (s.length < 2) return null;
          const a = s[0], b = s[s.length - 1];
          return `- ${n}: ${fmt(a[k])} → ${fmt(b[k])} (${signed(b[k] - a[k])} ${u} en ${span(daysBetween(a.date, b.date))})`;
        }).filter(Boolean);
      if (lines.length) L.push('', 'CAMBIO DESDE EL PRINCIPIO', ...lines);

      const shown = rows.length > 20 ? [rows[0], ...rows.slice(-19)] : rows;
      L.push('', `HISTORIAL${rows.length > 20 ? ' (primera medición y las 19 últimas)' : ''}`, 'Fecha | Peso kg | Grasa % (método) | Cintura cm | Nota');
      for (const e of shown) L.push([
        dateText(e.date, true), isNum(e.weight) ? fmt(e.weight, 2) : '-',
        e.fat !== null ? `${fmt(e.fat)} (${{ pinza: 'pinza', cinta: 'cinta', bascula: 'báscula' }[e.fatMethod]})` : '-',
        isNum(e.waist) ? fmt(e.waist) : '-', (e.note || '').replace(/\s+/g, ' ').trim() || '-',
      ].join(' | '));
    }
    L.push('', 'Ten en cuenta que la grasa medida en casa puede desviarse unos 3 o 4 puntos del valor real. Da más peso a la tendencia que al número suelto, y no compares métodos distintos entre sí.');
    return L.join('\n');
  }

  const api = { forDiet, SITES, SITE_NAME, METHOD_NAME, GOAL_NAME, TAPE, ASKS, isNum, fmt, signed, today, dateText, daysBetween, span, mean, ageAt, fatFolds, fatTape, derive, series, weightRate, feedback, headline, report, fatRange, latest, energy, indicators, LEVELS };
  if (typeof module !== 'undefined') module.exports = api; else root.Calc = api;
})(this);
