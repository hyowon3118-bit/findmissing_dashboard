/* ===== 대시보드 런타임: 데이터 불러오기 · 그림 등록/다시 그리기 ===== */
(function () {
  // [1] 데이터 파일 목록 (data/ 폴더, 수집 직후 GitHub Actions가 갱신)
  const FILES = { alerts: 'alerts.json', sgg_geo: 'sgg.geojson', sgg_stats: 'sgg_stats.json', km: 'km.json',
    km_tests: 'km_tests.json', composition: 'composition.json', missing: 'missing.json', meta: 'meta.json' };
  const store = {}, calcs = {}, draws = {};
  const bust = `?t=${Date.now()}`;                       // 브라우저 캐시 때문에 옛 데이터가 보이지 않게

  // [2] 데이터 조회: 원본 또는 계산 결과를 {status, data}로 돌려줌
  function data(id) {
    if (calcs[id]) {
      const ins = calcs[id].inputs.map(data);
      if (ins.some((d) => d.status === 'loading')) return { status: 'loading' };
      if (ins.some((d) => d.status !== 'ok')) return { status: 'error' };
      if (!calcs[id].cache) calcs[id].cache = { status: 'ok', data: calcs[id].fn(...ins.map((d) => d.data)) };
      return calcs[id].cache;
    }
    return store[id] || { status: 'loading' };
  }
  function calc(id, def) { calcs[id] = def; }

  // [3] 그림 등록/실행: 함수형 또는 {mount, update} 형
  function run(name) {
    const def = draws[name]; if (!def) return;
    document.querySelectorAll(`[data-draw="${name}"]`).forEach((el) => {
      try {
        if (typeof def === 'function') def(el);
        else { if (!el.__s) el.__s = def.mount(el); def.update(el, el.__s); }
      } catch (e) { console.error(`[dash] ${name}`, e); }
    });
  }
  function draw(name, def) { if (def === undefined) return run(name); draws[name] = def; run(name); }
  const redrawAll = () => Object.keys(draws).forEach(run);

  // [4] 갱신 시각 표시
  function fillMeta() {
    const m = data('meta'); if (m.status !== 'ok') return;
    document.querySelectorAll('[data-meta]').forEach((el) => { el.textContent = m.data[el.dataset.meta] ?? '—'; });
  }

  // [5] 모든 파일 불러온 뒤 다시 그리기
  Promise.all(Object.entries(FILES).map(([id, f]) => fetch(`data/${f}${bust}`)
    .then((r) => { if (!r.ok) throw new Error(f); return r.json(); })
    .then((d) => { store[id] = { status: 'ok', data: d }; })
    .catch((e) => { console.error('[dash] load', e); store[id] = { status: 'error' }; })))
    .then(() => { fillMeta(); redrawAll(); });

  // [6] 창 크기가 바뀌면 다시 그리기
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(redrawAll, 200); });

  window.dash = { data, calc, draw, colors: ['#8FAADC', '#C00000', '#10253F', '#8D8D8D', '#4A6A94'] };
})();
