/* ===== 분석 차트: KPI · 구성 막대 · 요일×시각 히트맵 · 공백률 히트맵 · KM 곡선 ===== */
(function () {
  const GROUPS = ['아동', '지적장애', '치매'];
  const PAL = () => window.FM_COLORS || dash.colors;
  const C = (i) => PAL()[i % PAL().length];
  const gColor = (g) => C(GROUPS.indexOf(g));
  const fmt1 = d3.format('.1f');

  /* --- [1] KPI 계산: 신규 경보 수 · 해제 수 · 치매 비중 · 착의 공백률 --- */
  dash.calc('kpis', {
    inputs: ['alerts'],
    title: '신규 경보 요약',
    description: '수집 시작 후 등록된 경보(left_trunc=0) 기준 건수와 비율',
    fn: (alerts) => {
      const n = alerts.filter((a) => Number(a.left_trunc) === 0);
      const pct = (k) => Math.round((k / n.length) * 1000) / 10;
      return [{
        new: n.length,
        resolved: n.filter((a) => Number(a.event) === 1).length,
        dementia_pct: pct(n.filter((a) => a.group === '치매').length),
        dress_missing_pct: pct(n.filter((a) => String(a.missing_items || '').split('·').includes('착의')).length),
      }];
    },
  });

  /* --- [2] 숫자 하나를 그리는 그림들 (상태가 ok가 아니면 — 표시) --- */
  const num = (name, src, pick) => dash.draw(name, (el) => {
    const d = dash.data(src);
    if (d.status === 'loading') { el.textContent = '—'; return; }
    el.classList.remove('dash-skeleton');
    const v = d.status === 'ok' ? pick(d.data) : null;
    el.textContent = v == null ? '—' : String(v);
  });
  const kpi = (field) => (rows) => (rows && rows[0] ? rows[0][field] : null);
  const med = (variable, level) => (rows) => {
    const r = (rows || []).find((x) => x.variable === variable && x.level === level);
    return r ? fmt1(r.median_h) : null;
  };
  num('t_new', 'kpis', kpi('new')); num('k_new', 'kpis', kpi('new'));
  num('k_res', 'kpis', kpi('resolved'));
  num('t_dem', 'kpis', (r) => (kpi('dementia_pct')(r) == null ? null : fmt1(kpi('dementia_pct')(r))));
  num('k_dem', 'kpis', (r) => (kpi('dementia_pct')(r) == null ? null : fmt1(kpi('dementia_pct')(r))));
  num('k_dress', 'kpis', (r) => (kpi('dress_missing_pct')(r) == null ? null : fmt1(kpi('dress_missing_pct')(r))));
  num('k_med', 'km_tests', med('전체', '전체'));
  num('t_med_id', 'km_tests', med('대상 유형', '지적장애'));
  num('t_med_dem', 'km_tests', med('대상 유형', '치매'));
  num('t_med_ch', 'km_tests', med('대상 유형', '아동'));

  /* --- 공통: 상태 메시지 · 툴팁 --- */
  function status(el, ids) {
    for (const id of ids) {
      const d = dash.data(id);
      if (d.status === 'loading') { el.replaceChildren(document.createTextNode('—')); return false; }
      if (d.status !== 'ok') { el.replaceChildren(); el.classList.remove('dash-skeleton'); d3.select(el).append('p').attr('class', 'fm-muted').text('데이터 로드 실패'); return false; }
    }
    el.classList.remove('dash-skeleton');
    return true;
  }
  function tipper(el) {
    const tip = d3.select(el).append('div').attr('class', 'fm-tip');
    return {
      show(ev, lines) {
        tip.selectAll('div').data(lines).join('div').text((d) => d);
        const box = el.getBoundingClientRect();
        let x = ev.clientX - box.left + 12, y = ev.clientY - box.top + 12;
        const tw = tip.node().offsetWidth;
        if (x + tw > box.width) x = Math.max(0, ev.clientX - box.left - tw - 12);
        tip.style('left', `${x}px`).style('top', `${y}px`).style('opacity', 1);
      },
      hide() { tip.style('opacity', 0); },
    };
  }

  /* --- [3] 신규 경보 vs 장기 실종자 100% 누적 막대 --- */
  dash.draw('comp', (el) => {
    if (!status(el, ['composition'])) return;
    el.replaceChildren();
    const rows = dash.data('composition').data;
    const sets = ['신규 경보', '장기 실종자'];
    const W = el.clientWidth || 400, rowH = 34, left = 118, H = sets.length * (rowH + 14) + 24;
    const x = d3.scaleLinear([0, 1], [left, W - 4]);
    const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H)
      .attr('role', 'img').attr('aria-label', '신규 경보와 장기 실종자의 대상 유형 구성 비율');
    const tt = tipper(el);
    sets.forEach((s, i) => {
      const part = GROUPS.map((g) => ({ g, n: Number((rows.find((r) => r.set === s && r.group === g) || {}).n || 0) }));
      const tot = d3.sum(part, (p) => p.n);
      let acc = 0;
      const y = 8 + i * (rowH + 14);
      svg.append('text').attr('x', 0).attr('y', y + rowH / 2 + 4).text(`${s} (${tot})`);
      part.forEach((p) => {
        const x0 = x(acc / tot), w = x((acc + p.n) / tot) - x0; acc += p.n;
        svg.append('rect').attr('x', x0).attr('y', y).attr('width', Math.max(0, w - 1)).attr('height', rowH)
          .style('fill', gColor(p.g))
          .on('pointermove', (ev) => tt.show(ev, [`${s} · ${p.g}`, `${p.n}명 (${fmt1((p.n / tot) * 100)}%)`]))
          .on('pointerleave', tt.hide);
        if (w > 44) svg.append('text').attr('x', x0 + 6).attr('y', y + rowH / 2 + 4)
          .style('fill', 'var(--color-bg)').style('font-weight', 600).text(`${p.g} ${Math.round((p.n / tot) * 100)}%`);
      });
    });
  });

  /* --- [4] 요일 × 시각 히트맵 (신규 경보의 첫 관측 시각) --- */
  dash.draw('dowhour', (el) => {
    if (!status(el, ['alerts'])) return;
    el.replaceChildren();
    const fmtH = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', hour: 'numeric', hourCycle: 'h23', weekday: 'short' });
    const DOW = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
    const grid = d3.range(7).map(() => d3.range(24).map(() => 0));
    dash.data('alerts').data.filter((a) => Number(a.left_trunc) === 0).forEach((a) => {
      const p = Object.fromEntries(fmtH.formatToParts(new Date(a.first_seen)).map((q) => [q.type, q.value]));
      grid[DOW[p.weekday]][Number(p.hour) % 24] += 1;
    });
    const W = el.clientWidth || 400, left = 22, top = 4, bottom = 18;
    const cw = (W - left) / 24, ch = Math.min(22, cw * 1.1), H = top + ch * 7 + bottom;
    const max = d3.max(grid.flat());
    const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H)
      .attr('role', 'img').attr('aria-label', '요일과 시각별 경보 첫 관측 건수 히트맵. 밤 22시부터 오전 7시까지는 0건');
    const tt = tipper(el);
    const names = ['월', '화', '수', '목', '금', '토', '일'];
    names.forEach((n, i) => svg.append('text').attr('x', 0).attr('y', top + ch * i + ch / 2 + 4).text(n));
    [0, 6, 12, 18, 23].forEach((h) => svg.append('text').attr('x', left + cw * h + cw / 2).attr('y', H - 4).attr('text-anchor', 'middle').text(h));
    grid.forEach((row, i) => row.forEach((v, h) => {
      svg.append('rect').attr('x', left + cw * h + 0.5).attr('y', top + ch * i + 0.5).attr('width', cw - 1).attr('height', ch - 1)
        .style('fill', v ? C(2) : 'var(--color-border-line)').style('fill-opacity', v ? 0.15 + 0.85 * (v / max) : 0.5)
        .on('pointermove', (ev) => tt.show(ev, [`${names[i]}요일 ${h}시`, `${v}건`]))
        .on('pointerleave', tt.hide);
    }));
  });

  /* --- [5] 유형 × 항목 공백률 히트맵 --- */
  dash.draw('missing', (el) => {
    if (!status(el, ['missing'])) return;
    el.replaceChildren();
    const rows = dash.data('missing').data;
    const items = ['키', '몸무게', '체격', '얼굴형', '두발형태', '두발색', '착의'];
    const W = el.clientWidth || 500, left = 66, top = 22, rowH = 34;
    const cw = (W - left) / items.length, H = top + rowH * GROUPS.length + 4;
    const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H)
      .attr('role', 'img').attr('aria-label', '대상 유형별 인상착의 항목 공백률. 착의 공백이 모든 유형에서 가장 높음');
    items.forEach((it, j) => svg.append('text').attr('x', left + cw * j + cw / 2).attr('y', 14).attr('text-anchor', 'middle').text(it));
    GROUPS.forEach((g, i) => {
      svg.append('text').attr('x', 0).attr('y', top + rowH * i + rowH / 2 + 4).text(g);
      items.forEach((it, j) => {
        const r = rows.find((q) => q.group === g && q.item === it);
        const v = r ? Number(r.pct) : 0;
        svg.append('rect').attr('x', left + cw * j + 1).attr('y', top + rowH * i + 1).attr('width', cw - 2).attr('height', rowH - 2)
          .style('fill', C(1)).style('fill-opacity', 0.06 + 0.85 * (v / 100));
        svg.append('text').attr('x', left + cw * j + cw / 2).attr('y', top + rowH * i + rowH / 2 + 4).attr('text-anchor', 'middle')
          .style('fill', v > 55 ? 'var(--color-bg)' : 'var(--color-fg)').style('font-variant-numeric', 'tabular-nums').text(fmt1(v));
      });
    });
  });

  /* --- [6] Kaplan-Meier 곡선 (선택한 비교 기준) --- */
  dash.draw('kmchart', (el) => {
    if (!status(el, ['km', 'km_tests'])) return;
    el.replaceChildren();
    const v = (window.FM && window.FM.kmVar) || '대상 유형';
    const pts = dash.data('km').data.filter((r) => r.variable === v).map((r) => ({ ...r, t: +r.t, s: +r.s, lo: +r.lo, hi: +r.hi }));
    const tests = dash.data('km_tests').data.filter((r) => r.variable === v);
    const levels = tests.map((r) => r.level);
    const color = (lv) => (v === '대상 유형' ? gColor(lv) : C(levels.indexOf(lv) + 3));
    const p = tests[0] && tests[0].p != null ? Number(tests[0].p) : null;

    const leg = d3.select(el).append('div').attr('class', 'fm-legend');
    tests.forEach((r) => { const s = leg.append('span'); s.append('i').style('background', color(r.level)); s.append('span').text(`${r.level} (n=${r.n}, 중앙값 ${fmt1(r.median_h)}시간)`); });
    if (p != null) leg.append('span').text(`log-rank p = ${p < 0.001 ? '<0.001' : d3.format('.3f')(p)}`);

    const W = el.clientWidth || 600, H = 280, m = { l: 40, r: 12, t: 8, b: 30 };
    const x = d3.scaleLinear([0, 168], [m.l, W - m.r]), y = d3.scaleLinear([0, 1], [H - m.b, m.t]);
    const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H)
      .attr('role', 'img').attr('aria-label', `${v}별 목록 잔존 확률 곡선`);
    svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickValues([0, 24, 48, 72, 96, 120, 144, 168]).tickFormat((d) => `${d}h`))
      .call((g) => g.selectAll('line,path').style('stroke', 'var(--cds-chart-axis)'));
    svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(d3.format('.0%')))
      .call((g) => g.select('.domain').remove()).call((g) => g.selectAll('line').attr('x2', W - m.l - m.r).style('stroke', 'var(--cds-chart-grid)'));
    svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(0.5)).attr('y2', y(0.5)).style('stroke', 'var(--cds-chart-reference)').style('stroke-dasharray', '3 3');
    const series = levels.map((lv) => {
      const s = pts.filter((q) => q.level === lv).sort((a, b) => a.t - b.t);
      if (s.length && s[s.length - 1].t < 168) s.push({ ...s[s.length - 1], t: 168 });
      return { lv, s };
    });
    series.forEach(({ lv, s }) => {
      svg.append('path').datum(s).attr('d', d3.area().curve(d3.curveStepAfter).x((d) => x(d.t)).y0((d) => y(d.lo)).y1((d) => y(d.hi)))
        .style('fill', color(lv)).style('fill-opacity', 0.12);
      svg.append('path').datum(s).attr('d', d3.line().curve(d3.curveStepAfter).x((d) => x(d.t)).y((d) => y(d.s)))
        .style('fill', 'none').style('stroke', color(lv)).style('stroke-width', 2);
    });
    // 툴팁: 커서 위치 시간에서 각 집단의 잔존 확률
    const tt = tipper(el);
    const rule = svg.append('line').attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--cds-chart-axis)').style('opacity', 0);
    svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).style('fill', 'transparent')
      .on('pointermove', (ev) => {
        const [mx] = d3.pointer(ev); const t = Math.max(0, Math.min(168, x.invert(mx)));
        rule.attr('x1', x(t)).attr('x2', x(t)).style('opacity', 1);
        tt.show(ev, [`등록 후 ${Math.round(t)}시간`, ...series.map(({ lv, s }) => {
          const i = d3.bisector((d) => d.t).right(s, t) - 1; return `${lv}: ${d3.format('.0%')(i >= 0 ? s[i].s : 1)} 남아 있음`;
        })]);
      })
      .on('pointerleave', () => { tt.hide(); rule.style('opacity', 0); });
  });

  /* --- [7] KM 요약 표 (선택한 비교 기준의 행만) --- */
  dash.draw('kmrows', (tb) => {
    const d = dash.data('km_tests');
    tb.replaceChildren();
    if (d.status !== 'ok') return;
    const v = (window.FM && window.FM.kmVar) || '대상 유형';
    const enc = (s) => String(s).replace(/%/g, '%25').replace(/&/g, '%26').replace(/=/g, '%3D').replace(/,/g, '%2C');
    d.data.filter((r) => r.variable === v).forEach((r) => {
      const tr = document.createElement('tr');
      tr.dataset.key = `${enc(r.variable)},${enc(r.level)}`;
      [r.level, r.n, r.events, fmt1(r.median_h), r.p == null ? '' : d3.format('.4f')(r.p)].forEach((c) => {
        const td = document.createElement('td'); td.textContent = String(c); tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
  });
})();
