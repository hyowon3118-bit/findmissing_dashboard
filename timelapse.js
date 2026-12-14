/* ===== 타임랩스 지도: 시군구 바탕 + 경보 점(등록 시 생성, 해제 시 소멸) + 시간 막대 ===== */
(function () {
  const GROUPS = ['아동', '지적장애', '치매'];
  const PAL = () => window.FM_COLORS || dash.colors;
  const C = (i) => PAL()[i % PAL().length];
  const gColor = (g) => C(GROUPS.indexOf(g));
  const HOUR = 3600e3;
  const fmtClock = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const fmtShort = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const fmtDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
  const fmtAxis = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' });
  const motion = () => window.matchMedia('(prefers-reduced-motion: no-preference)').matches;

  /* --- 지도 바탕 레이어 정의 --- */
  const LAYERS = {
    alerts: { label: '누적 경보 수 (재생 시점까지)', unit: '건' },
    density: { label: '인구밀도 (명/km², 로그 눈금)', unit: '명/km²' },
    old: { label: '65세 이상 인구 비율', unit: '%' },
  };

  /* --- 데이터 정리: 시각을 숫자로, 좌표 없는 경보는 지도에서 제외 --- */
  function prepare() {
    const rows = dash.data('alerts').data.filter((r) => r.lon != null && r.lat != null);
    return rows.map((r) => ({ ...r, t0: +new Date(r.first_seen), t1: r.removed_at ? +new Date(r.removed_at) : Infinity }));
  }

  dash.draw('timelapse', {
    /* [1] 한 번만 만드는 뼈대: 지도 · 옆 패널 · 시간 막대 · 재생 버튼 */
    mount(el) {
      el.replaceChildren();
      const root = d3.select(el).append('div').attr('class', 'tl');
      const mapBox = root.append('div').attr('class', 'tl-map');
      const svg = mapBox.append('svg').attr('role', 'img').attr('aria-label', '시군구 지도 위 실종경보 위치 타임랩스');
      const S = { el, svg, mapBox, playing: false, raf: null, t: null, sel: null, speed: 6 };
      S.gBase = svg.append('g'); S.gRing = svg.append('g'); S.gPts = svg.append('g');
      S.legend = mapBox.append('div').attr('class', 'tl-legend');
      S.tip = mapBox.append('div').attr('class', 'fm-tip');
      const side = root.append('div').attr('class', 'tl-side');
      S.clock = side.append('div').attr('class', 'tl-clock');
      const stats = side.append('div').attr('class', 'tl-stats');
      const stat = (label) => { const d = stats.append('div').attr('class', 'tl-stat'); const b = d.append('b').text('—'); d.append('span').text(label); return b; };
      S.sActive = stat('활성'); S.sNew = stat('당일 신규'); S.sRes = stat('당일 해제');
      S.detail = side.append('div').attr('class', 'tl-detail');
      S.detail.append('div').attr('class', 'fm-muted').text('점 또는 목록 클릭 시 상세 표시');
      side.append('div').attr('class', 'tl-listh').text('현재 최장기 경보 (상위 5건)');
      S.list = side.append('ol').attr('class', 'tl-list');
      const tl = root.append('div').attr('class', 'tl-time');
      const ctrl = tl.append('div').attr('class', 'tl-ctrl');
      S.play = ctrl.append('button').attr('type', 'button').attr('class', 'tl-btn').text('▶ 재생');
      S.speedSel = ctrl.append('select').attr('class', 'dash-select').attr('aria-label', '재생 속도');
      [[2, '1초 = 2시간'], [6, '1초 = 6시간'], [12, '1초 = 12시간'], [24, '1초 = 하루']].forEach(([v, t]) => S.speedSel.append('option').attr('value', v).text(t));
      S.speedSel.property('value', '6').on('change', () => { S.speed = Number(S.speedSel.property('value')); });
      S.toStart = ctrl.append('button').attr('type', 'button').attr('class', 'tl-btn').style('background', 'transparent').style('color', 'var(--color-fg)').text('처음으로');
      ctrl.append('span').attr('class', 'fm-muted').text('하단 그래프 클릭·드래그로 시점 이동');
      S.spark = tl.append('svg').attr('class', 'tl-spark').attr('role', 'img').attr('aria-label', '수집 시점별 활성 경보 수');

      S.play.on('click', () => { S.playing ? stop(S) : start(S); });
      S.toStart.on('click', () => { stop(S); S.t = S.tmin; renderTime(S); });
      return S;
    },

    /* [2] 데이터·필터·폭이 바뀔 때: 투영, 바탕 지도, 시간 막대를 다시 그림 */
    update(el, S) {
      const ids = ['alerts', 'sgg_geo', 'sgg_stats'];
      const bad = ids.map((id) => dash.data(id)).find((d) => d.status !== 'ok');
      if (bad) {
        if (bad.status === 'loading') return;
        el.classList.remove('dash-skeleton');
        S.clock.text('지도 로드 실패');
        return;
      }
      el.classList.remove('dash-skeleton');
      const FM = window.FM || { layer: 'alerts', group: 'all' };
      S.all = prepare();
      S.rows = FM.group === 'all' ? S.all : S.all.filter((r) => r.group === FM.group);
      S.layer = FM.layer;
      S.tmin = d3.min(S.all, (r) => r.t0);
      S.tmax = d3.max(S.all, (r) => Math.max(r.t0, Number.isFinite(r.t1) ? r.t1 : r.t0));
      if (S.t == null) S.t = S.tmin;
      if (S.sel && !S.rows.includes(S.sel)) S.sel = null;

      // 지도 투영 (폭에 맞춤)
      const geo = dash.data('sgg_geo').data;
      const W = S.mapBox.node().clientWidth || 500, H = Math.max(360, Math.min(680, W * 1.15));
      S.svg.attr('viewBox', `0 0 ${W} ${H}`).attr('height', H);
      const proj = d3.geoMercator().fitExtent([[6, 6], [W - 6, H - 6]], geo);
      S.proj = proj;
      const path = d3.geoPath(proj);
      const stats = new Map(dash.data('sgg_stats').data.map((r) => [String(r.sggcd), r]));
      S.stats = stats;
      S.paths = S.gBase.selectAll('path').data(geo.features, (f) => f.properties.sggcd).join('path')
        .attr('class', 'tl-sgg').attr('d', path)
        .on('pointermove', (ev, f) => {
          const st = stats.get(String(f.properties.sggcd)) || {};
          const v = valueOf(S, f.properties.sggcd);
          showTip(S, ev, [`${f.properties.sidonm} ${f.properties.sggnm}`, `${LAYERS[S.layer].label}: ${v == null ? '—' : d3.format(',.1~f')(v)}${LAYERS[S.layer].unit}`, `인구 ${d3.format(',')(st.pop || 0)}명`]);
        })
        .on('pointerleave', () => S.tip.style('opacity', 0));
      buildScale(S);
      drawLegend(S);

      // 시간 막대: 30분 간격 활성 경보 수 (선택한 대상 기준)
      const SW = S.spark.node().clientWidth || W, SH = 74, m = { l: 30, r: 8, t: 6, b: 18 };
      S.spark.attr('viewBox', `0 0 ${SW} ${SH}`).attr('height', SH).selectAll('*').remove();
      const bins = d3.range(S.tmin, S.tmax + 1, HOUR / 2).map((t) => ({ t, n: S.rows.filter((r) => r.t0 <= t && t < r.t1).length }));
      const sx = d3.scaleTime([S.tmin, S.tmax], [m.l, SW - m.r]);
      const sy = d3.scaleLinear([0, d3.max(bins, (b) => b.n) || 1], [SH - m.b, m.t]).nice();
      S.sx = sx;
      S.spark.append('path').datum(bins).attr('d', d3.area().x((b) => sx(b.t)).y0(sy(0)).y1((b) => sy(b.n)))
        .style('fill', C(3)).style('fill-opacity', 0.25);
      S.spark.append('path').datum(bins).attr('d', d3.line().x((b) => sx(b.t)).y((b) => sy(b.n)))
        .style('fill', 'none').style('stroke', C(3)).style('stroke-width', 1.2);
      const days = d3.range(Math.ceil(S.tmin / (7 * 24 * HOUR)) * 7 * 24 * HOUR, S.tmax, 7 * 24 * HOUR);
      S.spark.append('g').attr('transform', `translate(0,${SH - m.b})`)
        .call(d3.axisBottom(sx).tickValues(days.length ? days : sx.ticks(4)).tickFormat((d) => fmtAxis.format(d)))
        .call((g) => g.selectAll('line,path').style('stroke', 'var(--cds-chart-axis)'));
      S.spark.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(sy).ticks(3))
        .call((g) => g.select('.domain').remove()).call((g) => g.selectAll('line').style('stroke', 'var(--cds-chart-grid)'));
      S.cursor = S.spark.append('line').attr('y1', m.t).attr('y2', SH - m.b).style('stroke', 'var(--color-fg)').style('stroke-width', 1.5);
      const seek = (ev) => { const [mx] = d3.pointer(ev, S.spark.node()); S.t = Math.max(S.tmin, Math.min(S.tmax, +sx.invert(mx))); renderTime(S); };
      S.spark.on('pointerdown', (ev) => { stop(S); seek(ev); S.spark.node().setPointerCapture(ev.pointerId); })
        .on('pointermove', (ev) => { if (ev.buttons) seek(ev); });

      renderTime(S);
    },

    unmount(el, S) { if (S && S.raf) cancelAnimationFrame(S.raf); },
  });

  /* --- 재생 제어 --- */
  function start(S) {
    if (S.t >= S.tmax) S.t = S.tmin;
    S.playing = true; S.play.text('❚❚ 일시정지'); S.last = performance.now();
    const step = (now) => {
      if (!S.playing) return;
      const dt = Math.min(0.1, (now - S.last) / 1000); S.last = now;
      S.t = Math.min(S.tmax, S.t + dt * S.speed * HOUR);
      renderTime(S);
      if (S.t >= S.tmax) { stop(S); return; }
      S.raf = requestAnimationFrame(step);
    };
    S.raf = requestAnimationFrame(step);
  }
  function stop(S) { S.playing = false; if (S.raf) cancelAnimationFrame(S.raf); S.play.text('▶ 재생'); }

  /* --- 바탕 레이어 값과 색 --- */
  function valueOf(S, code) {
    const st = S.stats.get(String(code)) || {};
    if (S.layer === 'density') return st.density;
    if (S.layer === 'old') return st.old_ratio;
    return (S.cum && S.cum.get(String(code))) || 0;
  }
  function buildScale(S) {
    const vals = [...S.stats.values()];
    if (S.layer === 'density') S.scale = d3.scaleLog([d3.min(vals, (v) => v.density) || 1, d3.max(vals, (v) => v.density)], [0.05, 0.85]).clamp(true);
    else if (S.layer === 'old') S.scale = d3.scaleLinear(d3.extent(vals, (v) => v.old_ratio), [0.05, 0.85]);
    else {
      const full = d3.rollup(S.rows.filter((r) => r.precision === '시군구'), (v) => v.length, (r) => String(r.sggcd));
      S.scale = d3.scaleLinear([0, Math.max(1, d3.max(full.values()) || 1)], [0.04, 0.85]);
    }
  }
  function paintBase(S) {
    S.paths.style('fill', S.layer === 'alerts' ? 'var(--color-fg)' : C(4))
      .style('fill-opacity', (f) => { const v = valueOf(S, f.properties.sggcd); return S.layer === 'alerts' && !v ? 0.04 : S.scale(v || 0); });
  }
  function drawLegend(S) {
    S.legend.selectAll('*').remove();
    S.legend.append('div').text(LAYERS[S.layer].label);
    const ramp = S.legend.append('div').attr('class', 'tl-ramp');
    d3.range(6).forEach((i) => ramp.append('span').style('background', S.layer === 'alerts' ? 'var(--color-fg)' : C(4)).style('opacity', 0.05 + (i / 5) * 0.8));
    const ends = S.legend.append('div').attr('class', 'tl-ends');
    const [a, b] = S.scale.domain();
    const f = d3.format(S.layer === 'density' ? ',.0f' : ',.0f');
    ends.append('span').text(f(a)); ends.append('span').text(f(b));
  }
  function showTip(S, ev, lines) {
    S.tip.selectAll('div').data(lines).join('div').text((d) => d);
    const box = S.mapBox.node().getBoundingClientRect();
    let x = ev.clientX - box.left + 12; const y = ev.clientY - box.top + 12;
    const tw = S.tip.node().offsetWidth; if (x + tw > box.width) x = ev.clientX - box.left - tw - 12;
    S.tip.style('left', `${x}px`).style('top', `${y}px`).style('opacity', 1);
  }

  /* --- [3] 매 프레임: 현재 시점의 활성 경보 점 · 누적 레이어 · 패널 갱신 --- */
  function renderTime(S) {
    if (!S.rows || !S.proj) return;
    const t = S.t;
    const active = S.rows.filter((r) => r.t0 <= t && t < r.t1);
    // 누적 경보 레이어
    if (S.layer === 'alerts') {
      S.cum = d3.rollup(S.rows.filter((r) => r.precision === '시군구' && r.t0 <= t), (v) => v.length, (r) => String(r.sggcd));
    }
    paintBase(S);
    // 점
    S.gPts.selectAll('circle.live').data(active, (r) => r.no).join(
      (enter) => enter.append('circle').attr('class', 'tl-pt live').attr('r', 0)
        .attr('cx', (r) => S.proj([r.lon, r.lat])[0]).attr('cy', (r) => S.proj([r.lon, r.lat])[1])
        .call((e) => (motion() ? e.transition().duration(300).attr('r', 4.5) : e.attr('r', 4.5))),
      (update) => update,
      (exit) => (motion() ? exit.classed('live', false).on('click', null).transition().duration(300).attr('r', 0).remove() : exit.remove()),
    )
      .attr('cx', (r) => S.proj([r.lon, r.lat])[0]).attr('cy', (r) => S.proj([r.lon, r.lat])[1])
      .style('fill', (r) => gColor(r.group)).style('stroke', (r) => (r === S.sel ? 'var(--color-fg)' : 'var(--color-bg)'))
      .style('stroke-width', (r) => (r === S.sel ? 2.5 : 1))
      .on('click', (ev, r) => { S.sel = r; renderTime(S); })
      .on('pointermove', (ev, r) => showTip(S, ev, [`${r.group} · ${r.sex} ${r.age}세`, r.addr || '', `등록 후 ${Math.round((t - r.t0) / HOUR)}시간`]))
      .on('pointerleave', () => S.tip.style('opacity', 0));
    // 새로 뜬 경보(등록 3시간 이내)는 퍼지는 원으로 강조
    const fresh = motion() ? active.filter((r) => t - r.t0 < 3 * HOUR) : [];
    S.gRing.selectAll('circle').data(fresh, (r) => r.no).join('circle').attr('class', 'tl-ring')
      .attr('cx', (r) => S.proj([r.lon, r.lat])[0]).attr('cy', (r) => S.proj([r.lon, r.lat])[1])
      .attr('r', (r) => 4 + ((t - r.t0) / (3 * HOUR)) * 22)
      .style('fill', 'none').style('stroke', (r) => gColor(r.group)).style('stroke-width', 1.5)
      .style('stroke-opacity', (r) => 1 - (t - r.t0) / (3 * HOUR)).style('pointer-events', 'none');

    // 패널: 시계 · 카운터
    S.clock.text(fmtClock.format(t));
    const day = fmtDay.format(t);
    S.sActive.text(active.length);
    S.sNew.text(S.rows.filter((r) => r.t0 <= t && fmtDay.format(r.t0) === day).length);
    S.sRes.text(S.rows.filter((r) => Number.isFinite(r.t1) && r.t1 <= t && fmtDay.format(r.t1) === day).length);
    S.cursor && S.cursor.attr('x1', S.sx(t)).attr('x2', S.sx(t));

    // 목록: 경과 시간이 긴 순 5건
    const top = active.slice().sort((a, b) => a.t0 - b.t0).slice(0, 5);
    S.list.selectAll('li').data(top, (r) => r.no).join((e) => {
      const li = e.append('li'); li.append('i'); li.append('span'); li.append('b'); return li;
    }).on('click', (ev, r) => { S.sel = r; renderTime(S); })
      .call((li) => {
        li.select('i').style('background', (r) => gColor(r.group));
        li.select('span').text((r) => `${r.group} ${r.sex === '남자' ? '남' : '여'} ${r.age}세 · ${(r.addr || '').split(' ').slice(0, 2).join(' ')}`);
        li.select('b').text((r) => `${Math.round((t - r.t0) / HOUR)}h`);
      });

    // 선택한 경보 상세
    if (S.sel) {
      const r = S.sel, alive = r.t0 <= t && t < r.t1;
      const lines = [
        ['tl-dh', `${r.group} · ${r.sex} ${r.age}세`],
        ['', r.addr || '주소 미상'],
        ['', `등록 ${fmtShort.format(r.t0)} · ${Number.isFinite(r.t1) ? `해제 ${fmtShort.format(r.t1)}` : '현재 미해제'}`],
        ['', alive ? `현재 경과 ${Math.round((t - r.t0) / HOUR)}시간` : (t < r.t0 ? '아직 등록 전' : '이미 해제됨')],
        ...(Number.isFinite(r.t1) ? [['fm-muted', '해제된 경보는 인상착의를 공개하지 않음']] : [
        ['', `키 ${r.height ?? '—'}cm · 몸무게 ${r.weight ?? '—'}kg · 체격 ${r.build || '—'}`],
        ['', `얼굴형 ${r.face || '—'} · 두발 ${r.hair || '—'}/${r.haircolor || '—'} · 착의 ${r.dress || '(공란)'}`]]),
        ['tl-gap', r.missing_items ? `정보 공백 ${r.n_missing}개: ${r.missing_items}` : '정보 공백 없음'],
      ];
      S.detail.selectAll('div').data(lines).join('div').attr('class', (d) => d[0]).text((d) => d[1]);
    } else {
      S.detail.selectAll('div').data([['fm-muted', '점 또는 목록 클릭 시 상세 표시']]).join('div').attr('class', (d) => d[0]).text((d) => d[1]);
    }
  }
})();
