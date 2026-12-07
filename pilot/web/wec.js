const $ = (id) => document.getElementById(id);

function localTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '—' : date.toLocaleString('nl-NL', { dateStyle: 'medium', timeStyle: 'short' });
}

function text(value, fallback = '—') {
  return value == null || value === '' ? fallback : String(value);
}

function render(state) {
  const data = state?.data;
  const params = data?.params || {};
  const entries = Array.isArray(data?.entries) ? data.entries : [];
  $('wec-check-time').textContent = localTime(state?.checkedAt);
  $('wec-source-time').textContent = localTime(state?.sourceLastModified);
  $('wec-title').textContent = params.eventName || 'WEC timing';
  $('wec-subtitle').textContent = params.sessionName ? `${params.sessionName} · ${params.raceState || 'Status onbekend'}` : 'De Pi leest de openbaar gelinkte timingdata uit.';

  const progress = Number(params.percentProgressLive);
  const finished = progress >= 100 || ['Chk', 'Fin', 'Term'].includes(params.raceState);
  const live = Boolean(params.sessionName) && !finished;
  $('wec-state').textContent = state?.error ? 'Bron tijdelijk onbereikbaar' : live ? 'Sessie loopt volgens de feed' : finished ? 'Laatste gepubliceerde sessie' : 'Wachten op live sessie';
  $('wec-message').textContent = state?.error
    ? `${state.error} Laatst opgeslagen gegevens blijven zichtbaar.`
    : finished
      ? 'De publieke feed bevat momenteel een afgeronde sessie; dit is geen live timing op dit moment.'
      : live
        ? `Voortgang ${Number.isFinite(progress) ? `${progress}%` : 'onbekend'} · wordt automatisch ververst.`
        : 'De collector blijft de officiële publieke feed volgen en start sneller zodra een sessie actief wordt.';
  $('wec-session-meta').textContent = [params.sessionName, params.raceState && `Status ${params.raceState}`, entries.length && `${entries.length} auto’s`, params.airTemp != null && `Lucht ${params.airTemp} °C`, params.trackTemp != null && `Baan ${params.trackTemp} °C`].filter(Boolean).join(' · ') || 'Wacht op timingdata';

  const rows = [...entries].sort((a, b) => Number(a.ranking || 999) - Number(b.ranking || 999)).map((entry) => {
    const tr = document.createElement('tr');
    const values = [entry.ranking, `#${text(entry.number)} · ${text(entry.team)}`, entry.category, entry.lap, entry.lastlap, entry.gap, entry.bestLap, [entry.currentSector1, entry.currentSector2, entry.currentSector3].map((x) => text(x)).join(' · ')];
    for (const [index, value] of values.entries()) {
      const td = document.createElement('td');
      td.textContent = text(value);
      if (index === 1) {
        const detail = document.createElement('small');
        detail.textContent = text(entry.driver);
        td.append(document.createElement('br'), detail);
      }
      tr.append(td);
    }
    return tr;
  });
  if (!rows.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 8;
    cell.textContent = 'Nog geen auto’s in de feed.';
    row.append(cell);
    rows.push(row);
  }
  $('wec-rows').replaceChildren(...rows);
}

async function refresh() {
  try {
    const response = await fetch('/api/wec/current', { cache: 'no-store' });
    const state = await response.json();
    render(state);
  } catch {
    $('wec-state').textContent = 'Pi tijdelijk onbereikbaar';
    $('wec-message').textContent = 'De timingpagina kan de lokale collector niet bereiken.';
  }
}

refresh();
window.setInterval(refresh, 10000);
