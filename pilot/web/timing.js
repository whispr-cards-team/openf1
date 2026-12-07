// Pure timing projections. Times are milliseconds since the Unix epoch.
export const timeOf = value => value ? Date.parse(value) : NaN;
export const validLap = lap => Number.isFinite(lap.lap_duration) && lap.lap_duration > 0;
export function formatLap(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const ms = Math.round(seconds * 1000);
  return `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
}
export function formatGap(value) {
  if(Number.isFinite(value) && value>=0)return `+${value.toFixed(2)}`;
  const laps=typeof value==='string' && value.match(/^\+(\d+) LAPS?$/i);
  return laps?`+${laps[1]}L`:'—';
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
export function sectorTimes(lap,at) {
  let end=timeOf(lap?.date_start);
  const complete=validLap(lap||{}) && end+lap.lap_duration*1000<=at;
  return [1,2,3].map(sector=>{
    const value=lap?.[`duration_sector_${sector}`];
    end=Number.isFinite(value)&&value>0?end+value*1000:NaN;
    return Number.isFinite(value)&&value>0 && (complete||end<=at)?value:null;
  });
}
// A pace projection to a one-second gap, never a predicted overtake.
export function attackEstimate(data,rows,number,at,totalLaps=null) {
  const row=rows.find(r=>r.driver_number===number);
  if(row?.rank===1)return {status:'leader'};
  const ahead=rows.find(r=>r.rank===row?.rank-1);
  if(!row || !ahead || !Number.isFinite(row.interval) || row.interval<0 || typeof row.gap==='string' || typeof ahead.gap==='string')return {status:'unavailable',ahead};
  const gap=row.interval;
  const controls=data.race_control||[];
  const caution=flagsAt(controls,at);
  const safetyCar=latestAt(controls.filter(m=>m.category==='SafetyCar'),at);
  const safetyActive=safetyCar && /DEPLOYED|IN THIS LAP|VIRTUAL SAFETY CAR/i.test(safetyCar.message||'') && !/ENDING|ENDED/i.test(safetyCar.message||'');
  if(caution.red||caution.trackYellow||caution.sectors.size||safetyActive)return {status:'neutralized',ahead,gap};
  if(gap<=1)return {status:'close',ahead,gap,laps:0};
  const clean=lap=>{
    if(lap.is_pit_out_lap || data.laps.some(next=>next.driver_number===lap.driver_number && next.lap_number===lap.lap_number+1 && next.is_pit_out_lap && timeOf(next.date_start)<=at))return false;
    const from=timeOf(lap.date_start),to=from+lap.lap_duration*1000;
    const flags=flagsAt(controls,from);
    if(flags.red||flags.trackYellow||flags.sectors.size)return false;
    // Safety-car periods are conservatively excluded until a fresh clean window.
    return !controls.some(m=>{
      const date=timeOf(m.date);
      return date>=from && date<=to && (m.flag==='RED'||String(m.flag).includes('YELLOW')) || date>=from-300000 && date<=at && m.category==='SafetyCar';
    });
  };
  const own=[...row.laps].sort((a,b)=>b.lap_number-a.lap_number).slice(0,3);
  const pairs=own.map(lap=>[lap,ahead.laps.find(l=>l.lap_number===lap.lap_number)]);
  if(pairs.length<3 || pairs.some(([a,b],i)=>!b||!clean(a)||!clean(b)||i>0 && own[i-1].lap_number!==a.lap_number+1))return {status:'insufficient',ahead,gap};
  const recent=lap=>at-(timeOf(lap.date_start)+lap.lap_duration*1000)<=Math.max(180000,lap.lap_duration*2000);
  if(!recent(own[0])||!recent(pairs[0][1]))return {status:'insufficient',ahead,gap};
  const gain=pairs.map(([a,b])=>b.lap_duration-a.lap_duration).sort((a,b)=>a-b)[1];
  if(gain<=.05)return {status:'not-closing',ahead,gap,gain};
  const laps=Math.ceil((gap-1)/gain);
  if(totalLaps!==null && laps>totalLaps-row.lap)return {status:'beyond-race',ahead,gap,gain,laps};
  return {status:'closing',ahead,gap,gain,laps};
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
  return rows.map((row, index) => {
    const rank=race?row.position:row.best===null?null:index+1;
    const delta=row.best===null||!Number.isFinite(best)?null:row.best-best;
    const sample=race?latestAt((data.intervals||[]).filter(i=>i.driver_number===row.driver_number),at):null;
    const fresh=sample && at-timeOf(sample.date)<=12000;
    return {...row,rank,delta,
      gap:rank===1?0:race?(fresh?sample.gap_to_leader:null):delta,
      interval:rank===1?0:race?(fresh?sample.interval:null):row.best!==null && rows[index-1]?.best!==null?row.best-rows[index-1].best:null};
  });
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
export function recordedTrack(points,from,to) {
  const valid=points.filter(p=>timeOf(p.date)>=from&&timeOf(p.date)<=to&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&(p.x!==0||p.y!==0)).sort((a,b)=>timeOf(a.date)-timeOf(b.date));
  if(valid.length<30 || timeOf(valid[0].date)-from>1500 || to-timeOf(valid.at(-1).date)>1500)return null;
  const xs=valid.map(p=>p.x),ys=valid.map(p=>p.y);
  const diagonal=Math.hypot(Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys));
  if(!diagonal)return null;
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  if(distance(valid[0],valid.at(-1))>diagonal*.06)return null;
  if(valid.some((p,i)=>i>0&&(timeOf(p.date)-timeOf(valid[i-1].date)>2000||distance(p,valid[i-1])>diagonal*.2)))return null;
  return valid;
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

// Race-control sectors are marshal sectors, not the three timing sectors.
// Rebuild state from events so seeking backwards cannot retain future flags.
export function flagsAt(messages, at) {
  let red=null,trackYellow=null;
  const sectors=new Map();
  const events=messages.filter(m=>timeOf(m.date)<=at).sort((a,b)=>timeOf(a.date)-timeOf(b.date));
  for(const event of events) {
    const flag=(event.flag||'').toUpperCase();
    const scope=(event.scope||(Number.isInteger(event.sector)?'Sector':'Track')).toLowerCase();
    if(scope==='driver')continue;
    if(event.category==='SessionStatus' && /^(SESSION )?(RESTARTED|RESUMED|STARTED)\b/i.test(event.message||'')){
      red=null;trackYellow=null;sectors.clear();continue;
    }
    if((scope==='sector'||scope==='timingsector') && Number.isInteger(event.sector) && event.sector>0) {
      if(flag==='YELLOW'||flag==='DOUBLE YELLOW')sectors.set(event.sector,event);
      else if(flag==='CLEAR'||flag==='GREEN')sectors.delete(event.sector);
    } else if(scope==='track') {
      if(flag==='RED')red=event;
      else if(flag==='GREEN'||flag==='CHEQUERED'){red=null;trackYellow=null;sectors.clear();}
      else if(flag==='CLEAR'){trackYellow=null;sectors.clear();}
      else if(flag==='YELLOW'||flag==='DOUBLE YELLOW')trackYellow=event;
    }
  }
  return {red,trackYellow,sectors};
}
export function lapProgress(laps, at, sessionComplete, race) {
  const numbered=laps.filter(l=>Number.isInteger(l.lap_number)&&l.lap_number>0);
  const current=Math.max(0,...numbered.filter(l=>timeOf(l.date_start)<=at).map(l=>l.lap_number));
  // Archived replay knows the actual race distance. An unfinished session's
  // latest observed lap is not its total, and practice has no fixed distance.
  const total=race && sessionComplete
    ? Math.max(0,...numbered.map(l=>l.lap_number)) || null : null;
  return {current,total};
}
export function fastestLapAt(laps, at) {
  return completedLaps(laps,at).reduce((best,lap)=>{
    if(!best || lap.lap_duration<best.lap_duration)return lap;
    if(lap.lap_duration===best.lap_duration && timeOf(lap.date_start)<timeOf(best.date_start))return lap;
    return best;
  },null);
}

// Simplify only within 0.6 map units, so GPS noise on a straight cannot bow it.
function simplifyTrack(points,tolerance=.6) {
  if(points.length<3)return points;
  const kept=new Set([0,points.length-1]),pending=[[0,points.length-1]];
  while(pending.length) {
    const [from,to]=pending.pop(),a=points[from],b=points[to];
    const dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;
    let farthest=-1,distance=tolerance*tolerance;
    for(let i=from+1;i<to;i++) {
      const p=points[i],t=length?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/length)):0;
      const deviation=(p[0]-a[0]-t*dx)**2+(p[1]-a[1]-t*dy)**2;
      if(deviation>distance){distance=deviation;farthest=i;}
    }
    if(farthest>=0){kept.add(farthest);pending.push([from,farthest],[farthest,to]);}
  }
  return [...kept].sort((a,b)=>a-b).map(i=>points[i]);
}
// Quadratic joins meet at shared midpoints in bends, with aligned tangents.
// Long source edges retain an explicit straight centre; no spline spans them.
export function circuitPath(points, closed=false) {
  const finite=points.filter(p=>Number.isFinite(p[0])&&Number.isFinite(p[1]));
  const unique=finite.filter((p,i)=>!i||p[0]!==finite[i-1][0]||p[1]!==finite[i-1][1]);
  const vertices=simplifyTrack(unique);
  if(vertices.length<3)return vertices.map((p,i)=>`${i?'L':'M'}${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' ');
  if(closed && vertices[0][0]===vertices.at(-1)[0] && vertices[0][1]===vertices.at(-1)[1])vertices.pop();
  if(vertices.length<3)return vertices.map((p,i)=>`${i?'L':'M'}${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' ');
  const format=p=>`${p[0].toFixed(2)},${p[1].toFixed(2)}`;
  const joins=vertices.map((point,i)=>{
    if(!closed&&(i===0||i===vertices.length-1))return {entry:point,exit:point,curved:false};
    const prev=vertices[(i+vertices.length-1)%vertices.length],next=vertices[(i+1)%vertices.length];
    const incoming=[point[0]-prev[0],point[1]-prev[1]],outgoing=[next[0]-point[0],next[1]-point[1]];
    const before=Math.hypot(...incoming),after=Math.hypot(...outgoing);
    const cross=incoming[0]*outgoing[1]-incoming[1]*outgoing[0];
    const dot=incoming[0]*outgoing[0]+incoming[1]*outgoing[1];
    if(Math.abs(cross)<=1e-8*before*after&&dot>=0)return {entry:point,exit:point,curved:false};
    // Rounding stays inside the measured corner's control triangle. Limit its
    // perpendicular deviation to six map units (less than half the road width).
    const limit=Math.min(40,24/Math.max(1e-8,Math.abs(cross)/(before*after)));
    const trimBefore=Math.min(before/2,before>80?14:limit);
    const trimAfter=Math.min(after/2,after>80?14:limit);
    return {entry:[point[0]-incoming[0]*trimBefore/before,point[1]-incoming[1]*trimBefore/before],exit:[point[0]+outgoing[0]*trimAfter/after,point[1]+outgoing[1]*trimAfter/after],curved:true};
  });
  if(closed) {
    let path=`M${format(joins[0].entry)}`;
    vertices.forEach((point,i)=>{
      if(i)path+=` L${format(joins[i].entry)}`;
      if(joins[i].curved)path+=` Q${format(point)} ${format(joins[i].exit)}`;
    });
    return path+` L${format(joins[0].entry)} Z`;
  }
  let path=`M${format(vertices[0])}`;
  for(let i=1;i<vertices.length-1;i++) {
    path+=` L${format(joins[i].entry)}`;
    if(joins[i].curved)path+=` Q${format(vertices[i])} ${format(joins[i].exit)}`;
  }
  return path+` L${format(vertices.at(-1))}`;
}

// Sector boundaries come from the measured S1/S2 completion times on this lap.
export function timingSectorGeometry(points,lap) {
  const first=lap.duration_sector_1,second=lap.duration_sector_2,start=timeOf(lap.date_start);
  if(points.length<3||!Number.isFinite(first)||!Number.isFinite(second)||first<=0||second<=0||first+second>=lap.lap_duration)return null;
  const distances=[0];
  for(let i=1;i<points.length;i++)distances.push(distances[i-1]+Math.hypot(points[i].x-points[i-1].x,points[i].y-points[i-1].y));
  const total=distances.at(-1)+Math.hypot(points.at(-1).x-points[0].x,points.at(-1).y-points[0].y);
  if(!total)return null;
  const progressAt=at=>{
    const i=points.findIndex(p=>timeOf(p.date)>=at);
    if(i<=0)return null;
    const before=timeOf(points[i-1].date),after=timeOf(points[i].date);
    if(after<=before)return null;
    return (distances[i-1]+(distances[i]-distances[i-1])*(at-before)/(after-before))/total;
  };
  const s1=progressAt(start+first*1000),s2=progressAt(start+(first+second)*1000);
  if(s1===null||s2===null||s1<=0||s2<=s1||s2>=1)return null;
  return {ranges:[[0,s1],[s1,s2],[s2,1]],distances,total};
}

// Translate source flag locations to S1/S2/S3; source numbers are never UI sectors.
export function mapFlagSectors(points,geometry,markers) {
  const result=new Map();
  if(!geometry||!Array.isArray(markers)||markers.length<3)return result;
  const xs=points.map(p=>p.x),ys=points.map(p=>p.y),tolerance=Math.hypot(Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys))*.06;
  const sorted=[...markers].sort((a,b)=>a.number-b.number),positions=[];
  for(const [index,marker] of sorted.entries()) {
    if(marker.number!==index+1||!Number.isFinite(marker.trackPosition?.x)||!Number.isFinite(marker.trackPosition?.y))return result;
    let best=Infinity,progress=0;
    for(let i=1;i<points.length;i++) {
      const a=points[i-1],b=points[i],dx=b.x-a.x,dy=b.y-a.y,length=dx*dx+dy*dy;
      const t=length?Math.max(0,Math.min(1,((marker.trackPosition.x-a.x)*dx+(marker.trackPosition.y-a.y)*dy)/length)):0;
      const distance=Math.hypot(marker.trackPosition.x-a.x-t*dx,marker.trackPosition.y-a.y-t*dy);
      if(distance<best){best=distance;progress=(geometry.distances[i-1]+t*(geometry.distances[i]-geometry.distances[i-1]))/geometry.total;}
    }
    if(best>tolerance)return new Map();
    positions.push(progress);
  }
  for(let i=0;i<positions.length;i++) {
    const from=positions[i],next=positions[(i+1)%positions.length],length=(next-from+1)%1;
    if(length<.001||length>.3)return new Map();
    const spans=next>from?[[from,next]]:[[from,1],[0,next]];
    result.set(sorted[i].number,geometry.ranges.flatMap(([a,b],index)=>spans.some(([x,y])=>Math.min(b,y)-Math.max(a,x)>.001)?[index+1]:[]));
  }
  return result;
}
export function timingFlagSectors(message,mapping) {
  if(String(message.scope).toLowerCase()==='timingsector')return [1,2,3].includes(message.sector)?[message.sector]:[];
  return mapping.get(message.sector)||[];
}
export function raceControlText(message,mapping) {
  const text=message.message||'';
  if(!/sector/i.test(message.scope||'')&&!/\bSECTOR\s+\d+/i.test(text))return text;
  const number=message.sector??Number(text.match(/\bSECTOR\s+(\d+)/i)?.[1]);
  const sectors=timingFlagSectors({...message,sector:number},mapping);
  const location=sectors.length?`sector ${sectors.join(' en ')}`:'sector onbekend';
  const flag=String(message.flag||'').toUpperCase();
  const label={'YELLOW':'Gele vlag','DOUBLE YELLOW':'Dubbel geel','CLEAR':'Baan vrijgegeven','GREEN':'Groene vlag'}[flag];
  return label?`${label} — ${location}`:text.replace(/(?:TRACK\s+)?SECTOR\s+\d+/gi,location);
}
