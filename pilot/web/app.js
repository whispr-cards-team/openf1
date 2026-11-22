import {formatLap, elapsedLabel, standings, latestAt, timeOf, normalizeTrack, linePath, colorOf, locationWindow, indexLocations, locationAt} from './timing.js';
import {demoSessions, demoData, demoTrack} from './demo.js';

const $ = id => document.getElementById(id);
const svgNS = 'http://www.w3.org/2000/svg';
const state = {demo:true, sessions:demoSessions, session:demoSessions.at(-1), data:null, selected:[1,4], at:0, start:0, end:0, playing:false, buffering:false, speed:20, generation:0, controller:null, track:null, locationBuffers:new Map(), mapWanted:0, mapRetryAt:0, mapError:null, mapRequest:0, snapshotLoading:false, mapController:null, mapTimer:null, timer:null, loading:false, catalogLoaded:false};
let installPrompt = null;
function element(tag, attrs={}, text='') {
  const node = document.createElementNS(svgNS, tag);
  for (const [key,value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (text) node.textContent=text;
  return node;
}
function notice(message, error=false) {
  $('notice').textContent=message;
  $('notice').dataset.level=error?'error':'info';
}
function setLoading(loading) {
  state.loading=loading;
  for (const id of ['load-data','refresh','year','meeting']) $(id).disabled=loading;
  $('load-data').textContent=loading?'Data ophalen…':state.catalogLoaded?'OpenF1-data geladen':'Laad OpenF1-data';
}
async function api(endpoint, query={}, signal=state.controller?.signal) {
  const response=await fetch(`/api/${endpoint}?${new URLSearchParams(query)}`, {signal});
  const data=await response.json();
  if (!response.ok) throw new Error(data.error || 'De gegevens konden niet worden geladen. Probeer opnieuw.');
  if (!Array.isArray(data)) throw new Error('De databron gaf een onverwacht antwoord.');
  return data;
}
const shortSession = name => ({'Practice 1':'Training 1','Practice 2':'Training 2','Practice 3':'Training 3','Qualifying':'Kwalificatie','Sprint Qualifying':'Sprintkwali','Sprint Shootout':'Sprintkwali','Race':'Race','Sprint':'Sprint'}[name] || name);
function renderSessions() {
  $('sessions').replaceChildren(...state.sessions.map(session => {
    const button=document.createElement('button');
    button.className='session-tab'; button.textContent=shortSession(session.session_name);
    button.setAttribute('aria-current',String(session.session_key===state.session?.session_key));
    button.addEventListener('click',() => loadSession(session,state.demo));
    return button;
  }));
  const selected=$('sessions').querySelector('[aria-current=true]');
  if(selected) $('sessions').scrollLeft=Math.max(0,selected.offsetLeft-$('sessions').offsetLeft-80);
}
function stop() {
  state.playing=false; state.buffering=false; cancelAnimationFrame(state.timer); state.timer=null;
  $('play').textContent='▶'; $('play').setAttribute('aria-label','Sessiereplay afspelen');
}
function setAt(at) {
  state.at=Math.min(state.end,Math.max(state.start,at));
  state.mapWanted=state.at;
  $('timeline').value=String((state.at-state.start)/1000);
  render();
}
function startReplay() {
  if (!state.data || state.loading) return;
  if (state.playing) {stop();return;}
  if (state.at>=state.end) setAt(state.start);
  state.mapRetryAt=0;
  if(!state.demo)loadPositions(state.at);
  state.playing=true; $('play').textContent='Ⅱ'; $('play').setAttribute('aria-label','Sessiereplay pauzeren');
  let previous=performance.now(), lastRender=previous, lastMap=previous;
  const frame=now=>{
    if(!state.playing)return;
    const delta=Math.min(250,now-previous);previous=now;
    const next=Math.min(state.end,state.at+delta*state.speed);
    if(!state.demo && !state.locationBuffers.has(locationWindow(next,state.start).index)) {
      state.mapWanted=next;
      if(state.mapError && now<state.mapRetryAt){stop();$('map-quality').textContent=state.mapError;return;}
      if(!state.buffering){state.buffering=true;render();}
      $('map-quality').textContent='Posities laden… replay wacht op de buffer.';
      loadPositions(next);
    } else {
      state.at=next;state.mapWanted=next;
      if(state.buffering){state.buffering=false;render();lastRender=now;}
      if(now-lastRender>=500){render();$('timeline').value=String((state.at-state.start)/1000);lastRender=now;}
      else if(now-lastMap>=33){renderMap();lastMap=now;}
      if(!state.demo && now-lastRender<20)loadPositions(state.at);
      if(state.at>=state.end){setAt(state.end);stop();return;}
    }
    state.timer=requestAnimationFrame(frame);
  };
  state.timer=requestAnimationFrame(frame);
}
function sessionBounds(session, data) {
  const start=timeOf(session.date_start);
  const officialEnd=timeOf(session.date_end);
  const lastLap=Math.max(start,...data.laps.filter(l => Number.isFinite(l.lap_duration)).map(l => timeOf(l.date_start)+l.lap_duration*1000).filter(Number.isFinite));
  const lastPosition=Math.max(start,...data.position.map(p => timeOf(p.date)).filter(Number.isFinite));
  const end=Math.max(lastLap,lastPosition);
  return {start, end:end>start ? Math.min(end,Number.isFinite(officialEnd)?officialEnd:end,Date.now()) : Math.min(Number.isFinite(officialEnd)?officialEnd:start+3600000,Date.now())};
}
async function loadSession(session, demo=false) {
  stop(); state.controller?.abort(); state.mapController?.abort(); clearTimeout(state.mapTimer);
  const generation=++state.generation;
  state.controller=new AbortController(); state.mapRequest++; state.snapshotLoading=false; state.mapRetryAt=0; state.mapError=null;
  state.session=session; state.demo=demo; state.track=null; state.locationBuffers=new Map();
  state.data=null; setLoading(true); renderSessions();
  $('track-path').setAttribute('d',''); $('track-shadow').setAttribute('d',''); $('track-selected').setAttribute('d','');
  $('start-line').replaceChildren(); $('map-drivers').replaceChildren(); $('map-empty').textContent=demo?'':'Sessiedata ophalen…';
  $('standings').replaceChildren(); $('lap-chart').replaceChildren(); $('messages').replaceChildren();
  $('comparison-summary').textContent=''; $('driver-count').textContent='—'; $('completed-lap').textContent='—';
  $('play').disabled=true; $('timeline').disabled=true;
  for (const id of ['track-temp','air-temp','wind','rain']) $(id).textContent='—';
  $('weekend-title').textContent=demo?'Dutch Grand Prix':`${session.country_name || session.location} Grand Prix`;
  $('weekend-meta').textContent=`${session.circuit_short_name} · ${new Date(session.date_start).toLocaleDateString('nl-NL',{day:'numeric',month:'long',year:'numeric'})}`;
  $('connection').textContent=demo?'Demonstratie':'OpenF1-data';
  notice(demo?'Demo: gesimuleerde tijden en posities. Laad OpenF1-data om een echte sessie te bekijken.':'Sessiedata ophalen bij OpenF1. Dit kan enkele seconden duren.');
  try {
    let data, unavailable=[];
    if (demo) data=demoData(session);
    else {
      const query={session_key:session.session_key};
      // Sequential requests avoid bursts; the Pi shares its quota across clients.
      data={};
      for (const endpoint of ['drivers','laps','position','stints','weather','race_control']) {
        try {data[endpoint]=await api(endpoint,query);}
        catch (error) {
          if (error.name==='AbortError' || ['drivers','laps'].includes(endpoint)) throw error;
          data[endpoint]=[]; unavailable.push(endpoint);
        }
        if (generation!==state.generation) return;
      }
      if (!data.drivers.length) throw new Error('Nog geen coureursdata voor deze sessie. Kies een afgelopen sessie of probeer later opnieuw.');
    }
    if (generation!==state.generation) return;
    state.data=data;
    Object.assign(state,sessionBounds(session,data));
    const available=new Set(data.drivers.map(d => d.driver_number));
    state.selected=state.selected.filter(n => available.has(n));
    if (state.selected.length<2) state.selected=[...new Set([...state.selected,...data.drivers.slice(0,2).map(d => d.driver_number)])].slice(0,2);
    $('timeline').max=String(Math.max(1,(state.end-state.start)/1000));
    $('duration').textContent=elapsedLabel((state.end-state.start)/1000);
    $('timing-title').textContent=session.session_type==='Race'?'Klassering':'Rondetijden';
    $('timing-mode').textContent=session.session_type==='Race'?'Positie op tijdstip':session.session_type==='Qualifying'?'Snelste over alle kwalifases':'Snelste voltooide ronde';
    $('session-status').textContent=Date.now()<timeOf(session.date_end) && !demo?'Actieve sessie':'Replay';
    $('play').disabled=false; $('timeline').disabled=false;
    setAt(state.start+(state.end-state.start)*.65);
    if (demo) drawTrack(demoTrack);
    else {
      notice(`OpenF1-data · ${shortSession(session.session_name)}. Tijdlijn en tijden tonen het gekozen tijdstip.${session.session_type==='Qualifying'?' Kwali: snelste tijden over alle fasen, geen officiële startopstelling.':''}${unavailable.length?' Niet beschikbaar: '+unavailable.join(', ')+'.':''}`);
      await loadTrack(generation);
      if (generation===state.generation) await loadPositions(state.at, false);
    }
  } catch (error) {
    if (generation===state.generation && error.name!=='AbortError') {
      notice(error.message,true); $('map-empty').textContent='Geen sessiedata beschikbaar';
      $('messages').textContent='Kies een andere sessie of open de demo.';
    }
  } finally {if(generation===state.generation) {setLoading(false);if(state.data&&!state.demo)loadPositions(state.at);}}
}
function drawTrack(points) {
  let projected=points;
  if (!state.demo) {
    state.track=normalizeTrack(points);
    if (!state.track) { $('map-empty').textContent='Geen bruikbare circuitdata'; return; }
    projected=state.track.points;
  }
  const d=linePath(projected);
  for (const id of ['track-shadow','track-path','track-selected']) $(id).setAttribute('d',d);
  $('map-empty').textContent='';
  $('start-line').replaceChildren(element('rect',{x:projected[0][0]-8,y:projected[0][1]-4,width:16,height:8,fill:'#eff6fa',transform:`rotate(-30 ${projected[0][0]} ${projected[0][1]})`}),element('text',{x:projected[0][0]-20,y:projected[0][1]+28,fill:'#adbdce','font-size':13},'START / FINISH'));
  $('track-subtitle').textContent=state.demo?'Schematische demonstratie':'Circuitlijn uit OpenF1-locatiedata';
  renderMap();
}
async function loadTrack(generation) {
  const best=state.data.laps.filter(l => l.lap_duration>0 && l.lap_duration<=175 && l.date_start && !l.is_pit_out_lap).sort((a,b) => a.lap_duration-b.lap_duration)[0];
  if(!best) { $('map-empty').textContent='Geen circuitdata voor deze sessie'; return; }
  try {
    const start=timeOf(best.date_start), end=start+best.lap_duration*1000;
    const points=await api('location',{session_key:state.session.session_key,driver_number:best.driver_number,'date>':new Date(start).toISOString(),'date<':new Date(end).toISOString()});
    if(generation===state.generation) drawTrack(points);
  } catch(error) { if(generation===state.generation && error.name!=='AbortError') { $('map-empty').textContent='Circuitdata tijdelijk niet beschikbaar'; $('track-subtitle').textContent=error.message; } }
}
function schedulePositions(delay=300) {
  if(state.demo || !state.data) return;
  state.mapWanted=state.at;
  clearTimeout(state.mapTimer); state.mapTimer=setTimeout(()=>loadPositions(state.at),delay);
}
async function loadPositions(at=state.at, prefetch=true) {
  if(state.demo || !state.data || state.snapshotLoading || performance.now()<state.mapRetryAt)return;
  const wanted=locationWindow(at,state.start);
  let window=wanted;
  if(state.locationBuffers.has(wanted.index)) {
    if(!prefetch || wanted.end>=state.end || state.locationBuffers.has(wanted.index+1))return;
    window=locationWindow(wanted.end,state.start);
  }
  state.snapshotLoading=true;
  const generation=state.generation, request=++state.mapRequest;
  state.mapController=new AbortController();
  if(!state.locationBuffers.has(wanted.index))$('map-quality').textContent='Posities laden…';
  try {
    const points=await api('location',{session_key:state.session.session_key,'date>':new Date(window.from).toISOString(),'date<':new Date(window.to).toISOString()},state.mapController.signal);
    if(generation!==state.generation || request!==state.mapRequest)return;
    state.locationBuffers.set(window.index,indexLocations(points));
    const current=locationWindow(state.at,state.start).index;
    // Keep a bounded ring around the cursor, including one prefetched block.
    while(state.locationBuffers.size>4) {
      const farthest=[...state.locationBuffers.keys()].sort((a,b)=>Math.abs(b-current)-Math.abs(a-current))[0];
      state.locationBuffers.delete(farthest);
    }
    state.mapError=null;renderMap();
  } catch(error) {
    if(generation===state.generation && request===state.mapRequest && error.name!=='AbortError') {
      state.mapError=error.message;state.mapRetryAt=performance.now()+30000;
      if(!state.locationBuffers.has(locationWindow(state.at,state.start).index))stop();
      $('map-quality').textContent=error.message;
    }
  } finally {
    if(generation===state.generation && request===state.mapRequest) {
      state.snapshotLoading=false;
      if(!state.locationBuffers.has(locationWindow(state.mapWanted,state.start).index) && !state.mapError)loadPositions(state.mapWanted,false);
    }
  }
}
function renderMap() {
  const nodes=[];
  if (!state.data) return;
  const buffer=state.demo?null:state.locationBuffers.get(locationWindow(state.at,state.start).index);
  if(!state.demo && !buffer) {
    $('map-quality').textContent=state.mapError || 'Posities laden…';
    $('map-drivers').replaceChildren(); return;
  }
  for(const [index,driver] of state.data.drivers.entries()) {
    let point;
    if(state.demo) {
      const laps=state.data.laps.filter(l => l.driver_number===driver.driver_number);
      const lap=laps.find(l => timeOf(l.date_start)<=state.at && timeOf(l.date_start)+l.lap_duration*1000>=state.at);
      if(!lap) continue;
      const fraction=(state.at-timeOf(lap.date_start))/(lap.lap_duration*1000);
      const segments=demoTrack.length-1, segment=fraction*segments, a=demoTrack[Math.floor(segment)], b=demoTrack[Math.min(Math.floor(segment)+1,segments)], t=segment%1;
      point=[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t+(index%2)*3];
    } else {
      if(!state.track) continue;
      const location=locationAt(buffer.get(driver.driver_number),state.at);
      if(!location || (location.x===0 && location.y===0)) continue;
      point=state.track.project(location);
    }
    const selected=state.selected.includes(driver.driver_number);
    const group=element('g',{class:`map-driver${selected?' selected':''}`});
    group.append(element('circle',{cx:point[0],cy:point[1],r:selected?9:6,fill:colorOf(driver)}));
    if(selected) group.append(element('text',{x:point[0]+14,y:point[1]-12},driver.name_acronym));
    group.append(element('title',{},`${driver.full_name} (${driver.driver_number})`)); nodes.push(group);
  }
  $('map-drivers').replaceChildren(...nodes);
  if(state.demo) $('map-quality').textContent='Gesimuleerde posities';
  else $('map-quality').textContent=nodes.length?`Opgenomen posities · ${elapsedLabel((state.at-state.start)/1000)}`:'Geen GPS-metingen op dit tijdstip';
}
function render() {
  if(!state.data) return;
  const focusedDriver=document.activeElement?.dataset?.driver;
  const rows=standings(state.data,state.at,state.session.session_type);
  $('elapsed').textContent=elapsedLabel((state.at-state.start)/1000);
  $('timeline').setAttribute('aria-valuetext',elapsedLabel((state.at-state.start)/1000));
  $('driver-count').textContent=`${rows.length} coureurs`;
  $('completed-lap').textContent=`Ronde ${Math.max(0,...rows.map(r=>r.lap))}`;
  $('standings').replaceChildren(...rows.map(row => {
    const tr=document.createElement('tr'); tr.className=`driver-row${state.selected.includes(row.driver_number)?' selected':''}`;
    const rank=document.createElement('td'); rank.textContent=row.rank??'—';
    const name=document.createElement('td'),button=document.createElement('button');
    button.className='driver-button'; button.style.setProperty('--team',colorOf(row));
    button.setAttribute('aria-pressed',String(state.selected.includes(row.driver_number)));
    button.setAttribute('aria-label',`${row.name_acronym || row.driver_number} ${row.team_name} ${row.full_name} ${state.selected.includes(row.driver_number)?'uit vergelijking verwijderen':'vergelijken'}`);
    const label=document.createElement('span');label.textContent=`${row.name_acronym || row.driver_number} `;
    const team=document.createElement('small');team.textContent=row.team_name;label.append(team);button.append(label);
    if(state.selected.includes(row.driver_number)) {const check=document.createElement('span');check.className='check';check.setAttribute('aria-hidden','true');check.textContent='✓';button.append(check);}
    button.addEventListener('click',() => {
      const index=state.selected.indexOf(row.driver_number);
      if(index>=0) state.selected.splice(index,1);
      else {if(state.selected.length>=2) state.selected.shift();state.selected.push(row.driver_number);}
      render();
      // Replacing the table must not lose a keyboard user's place.
      [...$('standings').querySelectorAll('button')].find(b => b.dataset.driver===String(row.driver_number))?.focus({preventScroll:true});
    });
    button.dataset.driver=String(row.driver_number);name.append(button);
    const tire=document.createElement('td'),compound=document.createElement('span');compound.className=`compound ${(row.compound||'').toLowerCase()}`;compound.textContent=row.compound?row.compound[0]:'—';compound.title=row.compound || 'Banden onbekend';tire.append(compound);
    const time=document.createElement('td');time.className='best-time';time.textContent=formatLap(row.best);
    if(state.session.session_type!=='Race' && row.delta!==null && row.delta>0) {const delta=document.createElement('small');delta.textContent=`+${row.delta.toFixed(3)}`;time.append(delta);}
    tr.append(rank,name,tire,time);return tr;
  }));
  if(focusedDriver) [...$('standings').querySelectorAll('button')].find(b=>b.dataset.driver===focusedDriver)?.focus({preventScroll:true});
  $('timeline').value=String((state.at-state.start)/1000);
  renderWeather();renderMessages();renderComparison(rows);renderMap();
}
function renderWeather() {
  const weather=latestAt(state.data.weather,state.at);
  $('track-temp').textContent=Number.isFinite(weather?.track_temperature)?`${Math.round(weather.track_temperature)}°`:'—';
  $('air-temp').textContent=Number.isFinite(weather?.air_temperature)?`${Math.round(weather.air_temperature)}°`:'—';
  $('rain').textContent=weather ? weather.rainfall?'Regen':'Droog':'Onbekend';
  $('wind').textContent=Number.isFinite(weather?.wind_speed)?`Wind ${Math.round(weather.wind_speed*3.6)} km/u`:'Geen weerdata op dit tijdstip';
}
function renderMessages() {
  const messages=state.data.race_control.filter(m=>timeOf(m.date)<=state.at).sort((a,b)=>timeOf(b.date)-timeOf(a.date));
  $('message-count').textContent=String(messages.length);
  $('messages').replaceChildren(...messages.slice(0,8).map(message => {
    const block=document.createElement('div');block.className='message';block.dataset.flag=message.flag||'';
    const time=document.createElement('time');time.dateTime=message.date;time.textContent=new Date(message.date).toLocaleTimeString('nl-NL',{hour:'2-digit',minute:'2-digit'});
    const text=document.createElement('p');text.textContent=message.message;block.append(time,text);return block;
  }));
  if(!messages.length) {const p=document.createElement('p');p.className='empty';p.textContent='Geen berichten op dit tijdstip.';$('messages').append(p);}
}
function renderComparison(rows) {
  const selected=state.selected.map(n=>rows.find(r=>r.driver_number===n)).filter(Boolean);
  $('comparison-legend').replaceChildren(...selected.map(row=>{const span=document.createElement('span'), dot=document.createElement('i');dot.className='legend-dot';dot.style.background=colorOf(row);span.append(dot,document.createTextNode(row.name_acronym));return span;}));
  const all=selected.flatMap(r=>r.laps), chart=$('lap-chart');chart.replaceChildren(element('title',{id:'chart-title'},'Vergelijking van rondetijden'),element('desc',{id:'chart-desc'},'Elke punt is een voltooide ronde. De precieze rondetijd staat in de punttitel.'));
  if(!all.length) {chart.append(element('text',{x:550,y:105,'text-anchor':'middle',class:'chart-label'},selected.length?'Nog geen voltooide ronden op dit tijdstip.':'Kies coureurs in de klassering om te vergelijken.'));$('comparison-summary').textContent='';return;}
  const width=Math.max(320,chart.clientWidth);chart.setAttribute('viewBox',`0 0 ${width} 230`);
  const min=Math.min(...all.map(l=>l.lap_duration))-1, max=Math.max(...all.map(l=>l.lap_duration))+1;
  const maxLap=Math.max(2,...all.map(l=>l.lap_number));
  const x=lap=>70+(lap-1)/(maxLap-1)*(width-100), y=time=>175-(time-min)/(max-min)*140;
  for(let i=0;i<4;i++) {const value=min+(max-min)*i/3;chart.append(element('line',{x1:70,x2:width-30,y1:y(value),y2:y(value),class:'chart-grid'}),element('text',{x:57,y:y(value)+4,'text-anchor':'end',class:'chart-label'},formatLap(value)));}
  for(const lap of [...new Set([1,Math.round(maxLap/3),Math.round(maxLap*2/3),maxLap])]) chart.append(element('text',{x:x(lap),y:210,'text-anchor':'middle',class:'chart-label'},`R${lap}`));
  selected.forEach(row=>{
    const laps=[...row.laps].sort((a,b)=>a.lap_number-b.lap_number), color=colorOf(row);
    chart.append(element('path',{d:linePath(laps.map(l=>[x(l.lap_number),y(l.lap_duration)])),stroke:color,'stroke-width':2,fill:'none'}));
    laps.forEach(lap=>{const dot=element('circle',{cx:x(lap.lap_number),cy:y(lap.lap_duration),r:lap.is_pit_out_lap?5:3,fill:lap.is_pit_out_lap?'#17283b':color,stroke:color,'stroke-width':2});dot.append(element('title',{},`${row.name_acronym} · ronde ${lap.lap_number}: ${formatLap(lap.lap_duration)}${lap.is_pit_out_lap?' (pit-out)':''}`));chart.append(dot);});
  });
  $('comparison-summary').replaceChildren(...selected.map(row=>{const span=document.createElement('span');span.textContent=`${row.name_acronym}  `;const strong=document.createElement('strong');strong.textContent=`${formatLap(row.best)}`;span.append(strong,document.createTextNode(` beste · ${row.laps.length} ronden`));return span;}));
}
async function loadCatalog() {
  stop();state.controller?.abort();state.mapController?.abort();clearTimeout(state.mapTimer);state.generation++;state.snapshotLoading=false;
  state.controller=new AbortController();setLoading(true);notice('Raceweekenden ophalen bij OpenF1…');
  try {
    const sessions=await api('sessions',{year:$('year').value});
    if(!sessions.length) throw new Error('Geen sessies beschikbaar voor dit seizoen. Kies een ander jaar.');
    const meetings=new Map();
    for(const session of sessions) {if(!meetings.has(session.meeting_key)) meetings.set(session.meeting_key,[]);meetings.get(session.meeting_key).push(session);}
    state.catalog=meetings;state.catalogLoaded=true; $('meeting').replaceChildren(...[...meetings].map(([key,group])=>{const option=document.createElement('option');option.value=key;option.textContent=`${group[0].country_name} · ${group[0].circuit_short_name}`;return option;}));
    const completed=[...meetings].filter(([,group])=>group.some(s=>timeOf(s.date_start)<Date.now())).at(-1);
    const key=completed?.[0] ?? [...meetings.keys()][0];$('meeting').value=String(key);
    $('demo').hidden=false;await chooseMeeting();
  } catch(error) {if(error.name!=='AbortError')notice(error.message,true);}
  finally {setLoading(false);}
}
async function chooseMeeting() {
  const sessions=state.catalog?.get(Number($('meeting').value));
  if(!sessions) return;
  state.sessions=[...sessions].sort((a,b)=>timeOf(a.date_start)-timeOf(b.date_start));
  const selected=state.sessions.filter(s=>timeOf(s.date_start)<Date.now()).at(-1)??state.sessions[0];
  await loadSession(selected,false);
}
$('play').addEventListener('click',startReplay);
$('timeline').addEventListener('input',()=>{stop();setAt(state.start+Number($('timeline').value)*1000);schedulePositions();});
$('speed').addEventListener('change',()=>{state.speed=Number($('speed').value);});
$('end').addEventListener('click',()=>{stop();setAt(state.end);schedulePositions(0);});
$('load-data').addEventListener('click',loadCatalog);
$('year').addEventListener('change',()=>{if(state.catalogLoaded)loadCatalog();});
$('meeting').addEventListener('change',chooseMeeting);
$('refresh').addEventListener('click',()=>loadSession(state.session,state.demo));
$('demo').addEventListener('click',()=>{
  state.catalogLoaded=false;state.sessions=demoSessions;$('demo').hidden=true;
  const option=document.createElement('option');option.value='demo';option.textContent='Dutch Grand Prix — demo';$('meeting').replaceChildren(option);
  loadSession(demoSessions.at(-1),true);
});
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;});
$('install').addEventListener('click',async()=>{
  if(installPrompt){await installPrompt.prompt();installPrompt=null;return;}
  $('secure-context-help').hidden=window.isSecureContext;
  $('install-dialog').showModal();
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
new ResizeObserver(()=>{if(state.data)renderComparison(standings(state.data,state.at,state.session.session_type));}).observe($('lap-chart'));
for(let year=new Date().getFullYear();year>=2023;year--) {const option=document.createElement('option');option.value=year;option.textContent=year;$('year').append(option);}
// A known archived season is the default; no access to a current paid session is assumed.
$('year').value=String(Math.max(2023,new Date().getFullYear()-1));
if('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(()=>{});
loadSession(state.session,true);
