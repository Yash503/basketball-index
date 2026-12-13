// Thin Chart.js wrapper (Chart.js is loaded from a CDN as a global).
const live = [];

export function chartsAvailable() { return typeof window.Chart !== 'undefined'; }

export function destroyCharts() {
  while (live.length) live.pop().destroy();
}

export function makeChart(canvas, config) {
  if (!chartsAvailable()) {
    canvas.replaceWith(Object.assign(document.createElement('p'), {
      className: 'error', textContent: 'Chart.js failed to load from the CDN (offline?). Charts are unavailable.',
    }));
    return null;
  }
  const C = window.Chart;
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const light = document.documentElement.dataset.theme === 'light';
  C.defaults.color = css('--muted') || '#8a94a9';
  C.defaults.borderColor = light ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.06)';
  C.defaults.font.family = "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif";
  C.defaults.font.size = 12;
  C.defaults.plugins.legend.labels.usePointStyle = true;
  C.defaults.plugins.legend.labels.boxWidth = 8;
  Object.assign(C.defaults.plugins.tooltip, { backgroundColor: css('--surface-2') || '#1a2132', titleColor: css('--text') || '#eef1f7', bodyColor: css('--text') || '#c9d1e2',
    borderColor: css('--line') || '#2f3a52', borderWidth: 1, padding: 10, cornerRadius: 8, boxPadding: 4 });
  C.defaults.elements.line.borderJoinStyle = 'round';
  C.defaults.elements.point.hoverRadius = 5;
  const chart = new C(canvas, config);
  live.push(chart);
  const orig = chart.destroy.bind(chart);
  chart.destroy = () => { const i = live.indexOf(chart); if (i >= 0) live.splice(i, 1); orig(); };
  return chart;
}
