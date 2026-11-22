// Pure timing projections. Times are milliseconds since the Unix epoch.
export const timeOf = value => value ? Date.parse(value) : NaN;
export const validLap = lap => Number.isFinite(lap.lap_duration) && lap.lap_duration > 0;
export function formatLap(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const ms = Math.round(seconds * 1000);
  return `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
}
export function elapsedLabel(seconds) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(whole / 3600)).padStart(2, '0')}:${String(Math.floor(whole / 60) % 60).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`;
}
export function latestAt(records, at, field = 'date') {
  let latest = null, date = -Infinity;
  for (const record of records) {
    const timestamp = timeOf(record[field]);
    if (timestamp <= at && timestamp >= date) { latest = record; date = timestamp; }
  }
  return latest;
}
export function completedLaps(laps, at) {
  return laps.filter(lap => validLap(lap) && Number.isFinite(timeOf(lap.date_start)) && timeOf(lap.date_start) + lap.lap_duration * 1000 <= at);
}
export function standings(data, at, sessionType) {
  const race = sessionType === 'Race';
  const rows = data.drivers.map(driver => {
    const number = driver.driver_number;
    const laps = completedLaps(data.laps.filter(l => l.driver_number === number), at);
    const best = laps.length ? Math.min(...laps.map(l => l.lap_duration)) : null;
    const latest = [...laps].sort((a, b) => a.lap_number - b.lap_number).at(-1);
    const position = latestAt(data.position.filter(p => p.driver_number === number), at);
    const stint = [...data.stints].filter(s => s.driver_number === number && latest && s.lap_start <= latest.lap_number && s.lap_end >= latest.lap_number).sort((a, b) => b.stint_number - a.stint_number)[0];
    return {...driver, best, last: latest?.lap_duration ?? null, lap: latest?.lap_number ?? 0, laps, compound: stint?.compound ?? null, position: race ? position?.position ?? null : null};
  });
  rows.sort((a, b) => race ? (a.position ?? Infinity) - (b.position ?? Infinity) || b.lap - a.lap || a.driver_number - b.driver_number : (a.best ?? Infinity) - (b.best ?? Infinity) || a.driver_number - b.driver_number);
  const best = Math.min(...rows.filter(r => r.best !== null).map(r => r.best));
  return rows.map((row, index) => ({...row, rank: race ? row.position : row.best === null ? null : index + 1, delta: row.best === null || !Number.isFinite(best) ? null : row.best - best}));
}
export function normalizeTrack(points) {
  const valid = points.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y) && (p.x !== 0 || p.y !== 0));
  if (valid.length < 3) return null;
  const rawX=valid.map(p=>p.x),rawY=valid.map(p=>p.y);
  // Landscape orientation improves use of the screen; the same transform is
  // applied to the outline and every actual position sample.
  const rotated=Math.max(...rawY)-Math.min(...rawY)>Math.max(...rawX)-Math.min(...rawX);
  const orient=p=>rotated?{x:p.y,y:-p.x}:p;
  const oriented=valid.map(orient);
  const xs = oriented.map(p => p.x), ys = oriented.map(p => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const scale = Math.min(820 / Math.max(1, maxX - minX), 430 / Math.max(1, maxY - minY));
  const project = point => {
    const p=orient(point);
    return [90 + (820 - (maxX-minX)*scale)/2 + (p.x-minX)*scale, 65 + (430 - (maxY-minY)*scale)/2 + (maxY-p.y)*scale];
  };
  return {points: valid.map(project), project};
}
export function linePath(points) {
  return points.map(([x,y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
}
export function colorOf(driver) {
  return /^[0-9a-f]{6}$/i.test(driver.team_colour ?? '') ? `#${driver.team_colour}` : '#a7b9cc';
}

// A 176-second replay block plus two seconds of overlap at each edge stays
// inside the provider's 180-second query limit. Windows are reusable on seek.
export const LOCATION_BLOCK_MS = 176000;
export function locationWindow(at, sessionStart) {
  const index=Math.max(0,Math.floor((at-sessionStart)/LOCATION_BLOCK_MS));
  const start=sessionStart+index*LOCATION_BLOCK_MS;
  return {index,start,end:start+LOCATION_BLOCK_MS,from:start-2000,to:start+LOCATION_BLOCK_MS+2000};
}
export function indexLocations(points) {
  const drivers=new Map();
  for(const point of points) {
    const at=timeOf(point.date);
    if(!Number.isFinite(at)||!Number.isFinite(point.x)||!Number.isFinite(point.y)||(point.x===0&&point.y===0))continue;
    if(!drivers.has(point.driver_number))drivers.set(point.driver_number,[]);
    drivers.get(point.driver_number).push({at,x:point.x,y:point.y});
  }
  for(const samples of drivers.values())samples.sort((a,b)=>a.at-b.at);
  return drivers;
}
export function locationAt(samples, at) {
  if(!samples?.length)return null;
  let low=0,high=samples.length;
  while(low<high){const mid=(low+high)>>>1;if(samples[mid].at<=at)low=mid+1;else high=mid;}
  const before=samples[low-1],after=samples[low];
  // Never invent a location before the first sample or across long GPS gaps.
  if(!before||at-before.at>4000)return null;
  if(!after||after.at-before.at>2000)return before;
  const fraction=(at-before.at)/(after.at-before.at);
  return {x:before.x+(after.x-before.x)*fraction,y:before.y+(after.y-before.y)*fraction};
}
