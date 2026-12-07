import {formatLap, elapsedLabel, standings, latestAt, timeOf, normalizeTrack, linePath, colorOf, locationWindow, indexLocations, locationAt, flagsAt, lapProgress, fastestLapAt, circuitPath, formatGap, sectorTimes, attackEstimate, recordedTrack, timingSectorGeometry, mapFlagSectors, timingFlagSectors, raceControlText} from './timing.js';
import {demoData, demoTrack} from './demo.js';

const $ = id => document.getElementById(id);
const svgNS = 'http://www.w3.org/2000/svg';
const state = {demo:false, sessions:[], session:null, data:null, selected:[1,4], detailDriver:null, detailLap:'latest', at:0, start:0, end:0, playing:false, screenMode:false, buffering:false, speed:20, generation:0, controller:null, track:null, demoSpeedProfiles:null, timingRanges:[], flagSectorMap:new Map(), flagSignature:null, locationBuffers:new Map(), intervalBuffers:new Map(), intervalLoading:false, intervalRetryAt:0, mapWanted:0, mapRetryAt:0, mapError:null, mapRequest:0, snapshotLoading:false, mapController:null, mapTimer:null, timer:null, loading:false, catalogLoaded:false};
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
  for(let attempt=0;attempt<2;attempt++) {
    const response=await fetch(`/api/${endpoint}?${new URLSearchParams(query)}`, {signal});
    let data;
    try { data=await response.json(); }
    catch(error) { if(error.name!=='SyntaxError')throw error; }
    // A gateway may return an HTML error page while the pilot restarts.
    // Retry only transient gateway failures, once; preserve quota/access errors.
    if(attempt===0 && [502,503,504].includes(response.status)) {
      await new Promise((resolve,reject)=>{
        const abort=()=>{clearTimeout(timer);reject(new DOMException('Aborted','AbortError'));};
        const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve();},800);
        if(signal?.aborted)abort();
        else signal?.addEventListener('abort',abort,{once:true});
      });
      continue;
    }
    if (!response.ok) throw new Error(typeof data?.error==='string'?data.error:`De dataserver is tijdelijk niet bereikbaar (HTTP ${response.status}). Probeer opnieuw.`);
    if (endpoint==='circuit'?!Array.isArray(data?.marshalSectors):!Array.isArray(data)) throw new Error('De dataserver gaf geen geldige gegevens terug. Probeer opnieuw.');
    return data;
  }
}
const shortSession = name => ({'Practice 1':'Training 1','Practice 2':'Training 2','Practice 3':'Training 3','Qualifying':'Kwalificatie','Sprint Qualifying':'Sprintkwali','Sprint Shootout':'Sprintkwali','Race':'Race','Sprint':'Sprint'}[name] || name);
const sessionDataAvailable = session => {
  const end=timeOf(session.date_end);
  const start=timeOf(session.date_start);
  const estimatedEnd=Number.isFinite(end)?end:Number.isFinite(start)?start+3*60*60*1000:NaN;
  return Number.isFinite(estimatedEnd)&&estimatedEnd+30*60*1000<=Date.now();
};
function renderSessions() {
  $('sessions').replaceChildren(...state.sessions.map(session => {
    const button=document.createElement('button');
    button.className='session-tab'; button.textContent=shortSession(session.session_name);
    button.setAttribute('aria-current',String(session.session_key===state.session?.session_key));
    button.addEventListener('click',() => loadSession(session,false));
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
  state.session=session; state.demo=demo; state.track=null;state.demoSpeedProfiles=null;state.timingRanges=[];state.flagSectorMap=new Map();$('timing-sector-highlights').replaceChildren();state.flagSignature=null; state.locationBuffers=new Map(); state.intervalBuffers=new Map();state.intervalLoading=false;state.intervalRetryAt=0;
  $('flag-banner').hidden=true;$('circuit').dataset.flag='';$('circuit-panel').dataset.flag='';
  state.detailDriver=null;state.detailLap='latest';$('driver-detail').hidden=true;
  state.data=null; setLoading(true); renderSessions();
  $('gap-status').title=session.session_type==='Race'?'Race-intervallen op het gekozen tijdstip; ontbrekende metingen: —':'Verschil tussen beste voltooide rondetijden op het gekozen tijdstip';
  $('track-path').setAttribute('d',''); $('track-shadow').setAttribute('d',''); $('track-selected').setAttribute('d','');
  $('start-line').replaceChildren(); $('map-drivers').replaceChildren(); $('map-empty').textContent=demo?'':'Sessiedata ophalen…';
  $('track-subtitle').textContent=demo?'Schematische demonstratie':'Circuitlijn uit OpenF1-locatiedata';
  $('standings').replaceChildren(); $('lap-chart').replaceChildren(); $('messages').replaceChildren();
  $('comparison-summary').textContent=''; $('driver-count').textContent='—'; $('completed-lap').textContent='—';$('lap-counter').textContent='Ronde —';$('fastest-lap').hidden=true;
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
      // Load data needed to show the timing panel first; secondary panels follow.
      data={stints:[],weather:[],race_control:[]};
      for (const endpoint of ['drivers','laps','position']) {
        try {data[endpoint]=await api(endpoint,query);}
        catch (error) {
          if (error.name==='AbortError' || ['drivers','laps'].includes(endpoint)) throw error;
          data[endpoint]=[]; unavailable.push(endpoint);
        }
        if (generation!==state.generation) return;
      }
      if (!data.drivers.length) throw new Error('Nog geen coureursdata voor deze sessie. Kies een andere sessie of probeer later opnieuw.');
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
    if (demo) {
      state.timingRanges=[[0,.32],[.32,.68],[.68,1]];
      drawTrack(demoTrack);
      state.demoSpeedProfiles=makeDemoSpeedProfiles($('track-path'));
      renderMap();
      state.flagSignature=null;renderFlags();
    }
    else {
      setLoading(false);
      notice(`OpenF1-data · ${shortSession(session.session_name)}. Aanvullende sessiegegevens laden.${session.session_type==='Qualifying'?' Kwali: snelste tijden over alle fasen, geen officiële startopstelling.':''}`);
      const additional=['stints','weather','race_control'].map(async endpoint=>{
        try {data[endpoint]=await api(endpoint,{session_key:session.session_key});}
        catch(error){if(error.name==='AbortError')return;unavailable.push(endpoint);}
        if(generation===state.generation){state.data[endpoint]=data[endpoint];render();}
      });
      await Promise.all([loadTrack(generation),loadPositions(state.at,false),...additional]);
      if (generation===state.generation) notice(`OpenF1-data · ${shortSession(session.session_name)}. Tijdlijn en tijden tonen het gekozen tijdstip.${session.session_type==='Qualifying'?' Kwali: snelste tijden over alle fasen, geen officiële startopstelling.':''}${unavailable.length?' Niet beschikbaar: '+unavailable.join(', ')+'.':''}`);
    }
  } catch (error) {
    if (generation===state.generation && error.name!=='AbortError') {
      notice(error.message,true); $('map-empty').textContent='Geen sessiedata beschikbaar';
      $('messages').textContent='Kies een andere sessie of probeer later opnieuw.';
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
  const d=circuitPath(projected,true);
  for (const id of ['track-shadow','track-path','track-selected']) $(id).setAttribute('d',d);
  $('map-empty').textContent='';
  const first=projected[0],last=projected.at(-1),next=projected[Math.min(3,projected.length-1)],previous=projected[Math.max(0,projected.length-4)];
  const angle=Math.atan2(next[1]-first[1]+last[1]-previous[1],next[0]-first[0]+last[0]-previous[0])*180/Math.PI+90;
  const mark=element('rect',{x:first[0]-9,y:first[1]-3,width:18,height:6,fill:'#eff6fa',transform:`rotate(${angle} ${first[0]} ${first[1]})`});
  mark.append(element('title',{},state.demo?'Schematische start/finish':'Start/finish benaderd uit het begin van de opgenomen ronde'));
  $('start-line').replaceChildren(mark,element('text',{x:first[0]-20,y:first[1]+28,fill:'#adbdce','font-size':13},state.demo?'START / FINISH':'START / FINISH ≈'));
  $('track-subtitle').textContent=state.demo?'Schematische demonstratie':'Opgenomen circuitlijn';
  $('track-subtitle').title=state.demo?'Gesimuleerd circuit, geen exacte circuitkaart':`${points.length} metingen uit deze sessie; locatiedata en start/finish zijn benaderingen`;
  $('map-desc').textContent=state.demo?'Schematisch demonstratiecircuit met gesimuleerde posities':'Circuitlijn uit een gecontroleerde opgenomen ronde; locatie en start/finish zijn benaderingen.';

  renderMap();
}
function makeDemoSpeedProfiles(path) {
  const length=path.getTotalLength(),count=360,step=length/count,look=step*3;
  if(!length)return [];
  const curvature=Array.from({length:count},(_,i)=>{
    const at=i*step,before=path.getPointAtLength((at-look+length)%length),current=path.getPointAtLength(at),after=path.getPointAtLength((at+look)%length);
    const incoming=[current.x-before.x,current.y-before.y],outgoing=[after.x-current.x,after.y-current.y];
    const angle=Math.abs(Math.atan2(incoming[0]*outgoing[1]-incoming[1]*outgoing[0],incoming[0]*outgoing[0]+incoming[1]*outgoing[1]));
    return angle/(look*2);
  });
  const smooth=curvature.map((_,i)=>[-2,-1,0,1,2].reduce((sum,offset)=>sum+curvature[(i+offset+count)%count],0)/5);
  const ordered=[...smooth].sort((a,b)=>a-b),reference=ordered[Math.floor(ordered.length*.82)]||1;
  const turns=smooth.map(value=>Math.max(0,Math.min(1,value/(reference*.78))));
  return Array.from({length:5},(_,variant)=>{
    const cornerSpeed=.46+variant*.035,exitGain=.025+variant*.012,cumulative=[0];
    for(let i=0;i<count;i++){
      const prior=turns[(i-8+count)%count],exit=Math.max(0,prior-turns[i]);
      const speed=1-turns[i]*(1-cornerSpeed)+exit*exitGain;
      cumulative.push(cumulative.at(-1)+step/Math.max(.38,speed));
    }
    return {cumulative,total:cumulative.at(-1),count,length};
  });
}
function demoDistanceAt(profile,fraction) {
  if(!profile)return fraction;
  const target=Math.max(0,Math.min(1,fraction))*profile.total,values=profile.cumulative;
  let low=0,high=values.length-1;
  while(low<high){const mid=(low+high)>>>1;if(values[mid]<target)low=mid+1;else high=mid;}
  const index=Math.max(1,low),before=values[index-1],after=values[index],within=after>before?(target-before)/(after-before):0;
  return (index-1+within)/profile.count;
}
async function loadTrack(generation) {
  const candidates=state.data.laps.filter(l=>l.lap_duration>0 && l.lap_duration<=175 && l.date_start && !l.is_pit_out_lap).sort((a,b)=>a.lap_duration-b.lap_duration).slice(0,3);
  if(!candidates.length){$('map-empty').textContent='Geen circuitdata voor deze sessie';return;}
  try {
    for(const lap of candidates) {
      const start=timeOf(lap.date_start),end=start+lap.lap_duration*1000;
      const points=await api('location',{session_key:state.session.session_key,driver_number:lap.driver_number,'date>':new Date(start).toISOString(),'date<':new Date(end).toISOString()});
      if(generation!==state.generation)return;
      const complete=recordedTrack(points.filter(p=>p.driver_number===lap.driver_number),start,end);
      if(complete){
        const geometry=timingSectorGeometry(complete,lap);
        state.timingRanges=geometry?.ranges||[];
        drawTrack(complete);
        if(geometry)try {
          const reference=await api('circuit',{circuit_key:state.session.circuit_key,year:new Date(state.session.date_start).getUTCFullYear()});
          if(generation!==state.generation)return;
          state.flagSectorMap=mapFlagSectors(complete,geometry,reference.marshalSectors);
          state.flagSignature=null;renderFlags();renderMessages();
        } catch(error){if(error.name==='AbortError')throw error;}
        return;
      }
    }
    $('map-empty').textContent='Geen volledige circuitmeting beschikbaar';
    $('track-subtitle').textContent='Onvolledige meetronden worden niet tot een circuit verbonden';
  } catch(error) {if(generation===state.generation && error.name!=='AbortError'){$('map-empty').textContent='Circuitdata tijdelijk niet beschikbaar';$('track-subtitle').textContent=error.message;}}
}

function schedulePositions(delay=300) {
  if(state.demo || !state.data) return;
  state.mapWanted=state.at;
  clearTimeout(state.mapTimer); state.mapTimer=setTimeout(()=>loadPositions(state.at),delay);
}
async function loadIntervals(at=state.at,prefetch=true) {
  if(state.demo || !state.data || state.session.session_type!=='Race' || state.intervalLoading || performance.now()<state.intervalRetryAt)return;
  let window=locationWindow(at,state.start);
  if(state.intervalBuffers.has(window.index)) {
    if(!prefetch || window.end>=state.end || state.intervalBuffers.has(window.index+1))return;
    window=locationWindow(window.end,state.start);
  }
  const generation=state.generation;
  state.intervalLoading=true;
  try {
    const intervals=await api('intervals',{session_key:state.session.session_key,'date>':new Date(window.from).toISOString(),'date<':new Date(window.to).toISOString()});
    if(generation!==state.generation)return;
    state.intervalBuffers.set(window.index,intervals);
    const current=locationWindow(state.at,state.start).index;
    while(state.intervalBuffers.size>4) {
      const farthest=[...state.intervalBuffers.keys()].sort((a,b)=>Math.abs(b-current)-Math.abs(a-current))[0];
      state.intervalBuffers.delete(farthest);
    }
    state.data.intervals=[...state.intervalBuffers.values()].flat();
    $('gap-status').title='Race-intervallen op het gekozen replaytijdstip; ontbrekende of verouderde metingen: —';
    render();
  } catch(error) {
    if(generation===state.generation && error.name!=='AbortError') {
      state.intervalRetryAt=performance.now()+30000;
      $('gap-status').title=`Intervaldata tijdelijk niet beschikbaar: ${error.message}`;
    }
  } finally {
    if(generation===state.generation) {
      state.intervalLoading=false;
      if(!state.intervalBuffers.has(locationWindow(state.at,state.start).index) && performance.now()>=state.intervalRetryAt)loadIntervals(state.at,false);
    }
  }
}
async function loadPositions(at=state.at, prefetch=true) {
  loadIntervals(at,prefetch);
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
function renderFlags() {
  if(!state.data)return;
  const flags=flagsAt(state.data.race_control,state.at);
  const sectors=[...flags.sectors.keys()].sort((a,b)=>a-b);
  const highlighted=[...new Set([...flags.sectors.values()].flatMap(m=>timingFlagSectors(m,state.flagSectorMap)))].sort();
  const signature=JSON.stringify([flags.red?.date,flags.trackYellow?.flag,sectors.map(n=>[n,flags.sectors.get(n).flag]),highlighted,state.timingRanges]);
  if(signature===state.flagSignature)return;
  state.flagSignature=signature;
  const red=Boolean(flags.red),yellow=Boolean(flags.trackYellow)||sectors.length>0;
  $('circuit').dataset.flag=red?'RED':flags.trackYellow?'YELLOW':'';
  $('circuit-panel').dataset.flag=red?'RED':yellow?'YELLOW':'';
  $('flag-banner').hidden=!red&&!yellow;
  $('flag-banner').dataset.flag=red?'RED':'YELLOW';
  $('flag-banner').setAttribute('role',red?'alert':'status');
  $('flag-banner').setAttribute('aria-live',red?'assertive':'polite');
  const doubled=flags.trackYellow?.flag==='DOUBLE YELLOW'||[...flags.sectors.values()].some(m=>m.flag==='DOUBLE YELLOW');
  const location=highlighted.length?'sector '+highlighted.join(' en '):flags.trackYellow?'hele circuit':'sector onbekend';
  $('flag-title').textContent=red?'Rode vlag — sessie onderbroken':`${doubled?'Dubbel geel':'Gele vlag'} — ${location}`;
  const d=$('track-path').getAttribute('d');
  $('timing-sector-highlights').replaceChildren(...(red?[]:highlighted.filter(n=>state.timingRanges[n-1]).map(number=>{
    const [from,to]=state.timingRanges[number-1];
    const path=element('path',{d,pathLength:1,class:'timing-sector-highlight','data-timing-sector':number,'stroke-dasharray':`${to-from} ${1-(to-from)}`,'stroke-dashoffset':-from});
    path.append(element('title',{},`Sector ${number}: ${doubled?'dubbel geel':'gele vlag'}`));return path;
  })));
  $('flag-detail').textContent=red?'De sessie is stilgelegd. De melding blijft zichtbaar tot de hervatting.':'Er geldt een gele vlag op de baan.';
}

function renderMap() {
  renderFlags();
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
      const track=$('track-path');
      const length=track.getTotalLength();
      if(!length)continue;
      const position=track.getPointAtLength(demoDistanceAt(state.demoSpeedProfiles?.[index%5],fraction)*length);
      point=[position.x,position.y];
    } else {
      if(!state.track) continue;
      const location=locationAt(buffer.get(driver.driver_number),state.at);
      if(!location || (location.x===0 && location.y===0)) continue;
      point=state.track.project(location);
    }
    const selected=state.selected.includes(driver.driver_number);
    const group=element('g',{class:`map-driver${selected?' selected':''}`,role:'button',tabindex:0,'aria-label':`${driver.name_acronym||driver.driver_number} ${driver.full_name}: sectortijden en coureurdetails`,'data-map-driver':driver.driver_number});
    const open=()=>{state.detailDriver=driver.driver_number;state.detailLap='latest';render();};
    group.addEventListener('click',open);
    group.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();open();}});
    group.append(element('circle',{cx:point[0],cy:point[1],r:selected?9:6,fill:colorOf(driver)}));
    if(selected) group.append(element('text',{x:point[0]+14,y:point[1]-12},driver.name_acronym));
    group.append(element('title',{},`${driver.full_name} (${driver.driver_number})`)); nodes.push(group);
  }
  const focusedMapDriver=document.activeElement?.dataset?.mapDriver;
  $('map-drivers').replaceChildren(...nodes);
  if(focusedMapDriver)$('map-drivers').querySelector(`[data-map-driver="${focusedMapDriver}"]`)?.focus({preventScroll:true});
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
  document.documentElement.style.setProperty('--screen-drivers',rows.length||1);
  document.documentElement.style.setProperty('--screen-driver-pairs',Math.max(1,Math.ceil(rows.length/2)));
  $('screen-session').textContent=`${state.session.circuit_short_name} · ${shortSession(state.session.session_name)} · ${state.demo?'Demo':'OpenF1'}`;
  const race=state.session.session_type==='Race';
  const progress=lapProgress(state.data.laps,state.at,Date.now()>=timeOf(state.session.date_end),race);
  const lapLabel=`Ronde ${progress.current}${race?' / '+(progress.total??'—'):''}`;
  $('completed-lap').textContent=lapLabel;$('lap-counter').textContent=lapLabel;
  $('lap-counter').title=race?(progress.total?'Totaal gereden raceronden in deze sessie':'Totale raceafstand nog niet beschikbaar'):'Huidige ronde; deze sessie heeft geen vast rondetotaal';
  const fastest=fastestLapAt(state.data.laps,state.at);
  const fastestDriver=state.data.drivers.find(d=>d.driver_number===fastest?.driver_number);
  $('fastest-lap').hidden=!fastest;
  if(fastest) {
    $('fastest-lap').replaceChildren();
    const flag=document.createElement('span');flag.className='fastest-flag';flag.textContent='⚑';flag.setAttribute('aria-hidden','true');
    $('fastest-lap').append(flag,document.createTextNode(`Snelste ronde: ${fastestDriver?.name_acronym || fastest.driver_number} ${formatLap(fastest.lap_duration)} · ronde ${fastest.lap_number}`));
  }
  $('standings').replaceChildren(...rows.map(row => {
    const tr=document.createElement('tr'); tr.className=`driver-row${state.selected.includes(row.driver_number)?' selected':''}`;
    const rank=document.createElement('td'); rank.textContent=row.rank??'—';
    const name=document.createElement('td'),button=document.createElement('button');
    button.className='driver-button'; button.style.setProperty('--team',colorOf(row));
    button.setAttribute('aria-pressed',String(state.selected.includes(row.driver_number)));
    button.setAttribute('aria-controls','driver-detail');button.setAttribute('aria-expanded',String(state.detailDriver===row.driver_number));
    button.setAttribute('aria-label',`${row.name_acronym || row.driver_number} ${row.team_name} ${row.full_name} ${state.selected.includes(row.driver_number)?'uit vergelijking verwijderen':'vergelijken'}`);
    const label=document.createElement('span');label.textContent=`${row.name_acronym || row.driver_number} `;
    const team=document.createElement('small');team.textContent=row.team_name;label.append(team);button.append(label);
    if(state.selected.includes(row.driver_number)) {const check=document.createElement('span');check.className='check';check.setAttribute('aria-hidden','true');check.textContent='✓';button.append(check);}
    button.addEventListener('click',() => {
      const index=state.selected.indexOf(row.driver_number);
      if(index>=0) state.selected.splice(index,1);
      else {if(state.selected.length>=2) state.selected.shift();state.selected.push(row.driver_number);}
      state.detailDriver=row.driver_number;state.detailLap='latest';render();
      // Replacing the table must not lose a keyboard user's place.
      [...$('standings').querySelectorAll('button')].find(b => b.dataset.driver===String(row.driver_number))?.focus({preventScroll:true});
    });
    button.dataset.driver=String(row.driver_number);name.append(button);
    const tire=document.createElement('td'),compound=document.createElement('span');compound.className=`compound ${(row.compound||'').toLowerCase()}`;compound.textContent=row.compound?row.compound[0]:'—';compound.title=row.compound || 'Banden onbekend';tire.append(compound);
    const time=document.createElement('td');time.className='best-time';
    if(fastest?.driver_number===row.driver_number) {
      time.classList.add('session-fastest');
      const flag=document.createElement('span');flag.className='fastest-flag';flag.textContent='⚑';flag.setAttribute('role','img');flag.setAttribute('aria-label','Snelste ronde van de sessie');
      time.append(flag);
    }
    time.append(document.createTextNode(formatLap(row.best)));
    const gaps=document.createElement('span');gaps.className='gap-values';
    for(const [prefix,label,value] of [['V','Verschil met voorligger',row.interval],['K','Achterstand op koploper',row.gap]]) {
      const gap=document.createElement('span');gap.className=prefix==='V'?'gap-ahead':'gap-leader';
      const text=row.rank===1?'—':formatGap(value);
      gap.textContent=`${prefix} ${text}`;gap.title=`${label}: ${row.rank===1?'koploper':text} ${Number.isFinite(value)&&row.rank!==1?'seconden':''}`;
      gap.setAttribute('aria-label',gap.title);gaps.append(gap);
    }
    time.append(gaps);
    tr.append(rank,name,tire,time);return tr;
  }));
  if(focusedDriver) [...$('standings').querySelectorAll('button')].find(b=>b.dataset.driver===focusedDriver)?.focus({preventScroll:true});
  $('timeline').value=String((state.at-state.start)/1000);
  renderWeather();renderMessages();renderComparison(rows);renderMap();renderDriverDetail(rows);
}
function renderDriverDetail(rows) {
  const row=rows.find(r=>r.driver_number===state.detailDriver);
  $('driver-detail').hidden=!row;
  if(!row)return;
  const available=state.data.laps.filter(l=>l.driver_number===row.driver_number && timeOf(l.date_start)<=state.at).sort((a,b)=>b.lap_number-a.lap_number);
  const latest=[...row.laps].sort((a,b)=>b.lap_number-a.lap_number)[0]||available[0];
  if(state.detailLap!=='latest' && !available.some(l=>l.lap_number===Number(state.detailLap)))state.detailLap='latest';
  const lap=state.detailLap==='latest'?latest:available.find(l=>l.lap_number===Number(state.detailLap));
  const options=['latest',...available.map(l=>String(l.lap_number))];
  if($('detail-lap').dataset.options!==options.join(',')) {
    $('detail-lap').replaceChildren(...options.map(value=>{const option=document.createElement('option');option.value=value;option.textContent=value==='latest'?'Laatste voltooide ronde':`Ronde ${value}`;return option;}));
    $('detail-lap').dataset.options=options.join(',');
  }
  $('detail-lap').value=state.detailLap;
  $('detail-lap').options[0].textContent=row.laps.length?'Laatste voltooide ronde':'Actuele ronde';
  $('detail-title').textContent=`${row.name_acronym||row.driver_number} · ${row.full_name}`;
  $('detail-source').textContent=`${state.demo?'Demo · gesimuleerde':'OpenF1 · gemeten'} sectortijden${lap?' · ronde '+lap.lap_number:''}`;
  sectorTimes(lap,state.at).forEach((value,i)=>{$(`detail-s${i+1}`).textContent=value===null?'—':`${value.toFixed(3)} s`;});
  const race=state.session.session_type==='Race';
  const ahead=rows.find(r=>r.rank===row.rank-1);
  $('detail-ahead').textContent=row.rank===1?'Koploper · geen voorligger':ahead?`Voorligger: ${ahead.name_acronym||ahead.driver_number} · ${formatGap(row.interval)}${Number.isFinite(row.interval)?' s':''}${race?'':' op beste ronde'}`:'Voorligger of interval nog niet beschikbaar';
  if(!race) {
    $('detail-attack').textContent='Aanvalsschatting alleen tijdens races.';
    $('detail-assumption').textContent='S1–S3 zijn de gemeten rondesectoren; ontbrekende metingen blijven —.';
    return;
  }
  const total=lapProgress(state.data.laps,state.at,Date.now()>=timeOf(state.session.date_end),true).total;
  const estimate=attackEstimate(state.data,rows,row.driver_number,state.at,total);
  const text={leader:'Geen positie voor je om aan te vallen.',unavailable:'Geen schatting: actueel interval of dezelfde raceronde ontbreekt.',neutralized:'Geen aanvalsschatting tijdens geel, rood of safety car.',insufficient:'Nog drie recente, vergelijkbare ronden zonder pitstop of neutralisatie nodig.','not-closing':'Je loopt bij dit tempo niet in op de voorligger.','beyond-race':'Binnen één seconde komen valt bij dit tempo buiten de resterende raceafstand.',close:'Nu binnen 1 seconde van de voorligger.',closing:`Binnen 1 seconde na circa ${estimate.laps} ${estimate.laps===1?'ronde':'ronden'}.`};
  $('detail-attack').textContent=text[estimate.status];
  $('detail-assumption').textContent=`${Number.isFinite(estimate.gain)?(estimate.gain>=0?'Tempowinst ':'Tempoverlies ')+Math.abs(estimate.gain).toFixed(2)+' s/ronde · ':''}Schatting uit de laatste 3 vergelijkbare ronden bij gelijkblijvend tempo; geen voorspelling van een inhaalactie.`;
}
$('close-driver-detail').addEventListener('click',()=>{const number=state.detailDriver;state.detailDriver=null;$('driver-detail').hidden=true;$('standings').querySelector(`[data-driver="${number}"]`)?.focus({preventScroll:true});});
$('detail-lap').addEventListener('change',()=>{state.detailLap=$('detail-lap').value;renderDriverDetail(standings(state.data,state.at,state.session.session_type));});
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
    const text=document.createElement('p');text.textContent=raceControlText(message,state.flagSectorMap);block.append(time,text);return block;
  }));
  if(!messages.length) {const p=document.createElement('p');p.className='empty';p.textContent='Geen berichten op dit tijdstip.';$('messages').append(p);}
  fitScreenMessages();
}
function fitScreenMessages() {
  const messages=[...$('messages').querySelectorAll('.message')];
  for(const message of messages)message.hidden=false;
  if(!state.screenMode)return;
  const list=$('messages'), bottom=list.getBoundingClientRect().bottom-4;
  let full=false;
  for(const message of messages) {if(full||message.getBoundingClientRect().bottom>bottom){message.hidden=true;full=true;}}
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
  const generation=state.generation;
  state.controller=new AbortController();setLoading(true);notice('Raceweekenden ophalen bij OpenF1…');
  try {
    const sessions=await api('sessions',{year:$('year').value});
    if(generation!==state.generation)return;
    if(!sessions.length) throw new Error('Geen sessies beschikbaar voor dit seizoen. Kies een ander jaar.');
    const meetings=new Map();
    for(const session of sessions) {if(!meetings.has(session.meeting_key)) meetings.set(session.meeting_key,[]);meetings.get(session.meeting_key).push(session);}
    const latestDate=group=>Math.max(...group.map(session=>timeOf(session.date_start)));
    const newestFirst=[...meetings].sort((a,b)=>latestDate(b[1])-latestDate(a[1]));
    state.catalog=meetings;state.catalogLoaded=true; $('meeting').replaceChildren(...newestFirst.map(([key,group])=>{const option=document.createElement('option');option.value=key;option.textContent=`${group[0].country_name} · ${group[0].circuit_short_name}`;return option;}));
    const completed=newestFirst.find(([,group])=>group.some(sessionDataAvailable));
    const key=completed?.[0] ?? newestFirst[0][0];$('meeting').value=String(key);
    await chooseMeeting();
  } catch(error) {if(generation===state.generation && error.name!=='AbortError'){
    if(!state.catalogLoaded){const option=document.createElement('option');option.value='';option.textContent='Geen OpenF1-data beschikbaar';$('meeting').replaceChildren(option);}
    notice(error.message,true);
  }}
  finally {if(generation===state.generation)setLoading(false);}
}
async function chooseMeeting() {
  const sessions=state.catalog?.get(Number($('meeting').value));
  if(!sessions) return;
  state.sessions=[...sessions].sort((a,b)=>timeOf(b.date_start)-timeOf(a.date_start));
  const selected=state.sessions.find(sessionDataAvailable)??state.sessions[0];
  await loadSession(selected,false);
}
$('play').addEventListener('click',startReplay);
$('timeline').addEventListener('input',()=>{stop();setAt(state.start+Number($('timeline').value)*1000);schedulePositions();});
$('speed').addEventListener('change',()=>{state.speed=Number($('speed').value);});
$('end').addEventListener('click',()=>{stop();setAt(state.end);schedulePositions(0);});
$('load-data').addEventListener('click',loadCatalog);
$('year').addEventListener('change',loadCatalog);
$('meeting').addEventListener('change',chooseMeeting);
$('refresh').addEventListener('click',()=>loadSession(state.session,state.demo));
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;});
$('install').addEventListener('click',async()=>{
  if(installPrompt){await installPrompt.prompt();installPrompt=null;return;}
  $('secure-context-help').hidden=window.isSecureContext;
  $('install-dialog').showModal();
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
new ResizeObserver(()=>{if(state.data)renderComparison(standings(state.data,state.at,state.session.session_type));}).observe($('lap-chart'));
for(let year=new Date().getFullYear();year>=2023;year--) {const option=document.createElement('option');option.value=year;option.textContent=year;$('year').append(option);}
$('year').value=String(Math.max(2023,new Date().getFullYear()));
if('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(()=>{});
loadCatalog();



let screenOwnsFullscreen=false;
async function setScreenMode(enabled, fullscreen=false, focus=false) {
  state.screenMode=enabled;
  document.documentElement.classList.toggle('screen-mode',enabled);
  document.body.classList.toggle('screen-mode',enabled);
  $('screen-mode').setAttribute('aria-pressed',String(enabled));
  const url=new URL(window.location.href);
  if(enabled)url.searchParams.set('screen','1');else url.searchParams.delete('screen');
  history.replaceState(null,'',url);
  if(state.data)render();
  if(focus)$(enabled?'exit-screen':'screen-mode').focus({preventScroll:true});
  if(enabled && fullscreen && !document.fullscreenElement && document.documentElement.requestFullscreen) {
    try {await document.documentElement.requestFullscreen();if(state.screenMode)screenOwnsFullscreen=true;else await document.exitFullscreen();} catch { /* Dashboard fit also works without browser fullscreen support. */ }
  } else if(!enabled && screenOwnsFullscreen && document.fullscreenElement) {
    screenOwnsFullscreen=false;await document.exitFullscreen().catch(()=>{});
  }
}
$('screen-mode').addEventListener('click',()=>setScreenMode(true,true,true));
$('exit-screen').addEventListener('click',()=>setScreenMode(false,false,true));
document.addEventListener('keydown',event=>{if(event.key!=='Escape')return;if(state.detailDriver!==null){$('close-driver-detail').click();return;}if(state.screenMode)setScreenMode(false,false,true);});
document.addEventListener('fullscreenchange',()=>{if(screenOwnsFullscreen&&!document.fullscreenElement){screenOwnsFullscreen=false;setScreenMode(false,false,true);}});
new ResizeObserver(fitScreenMessages).observe($('messages'));
if(new URLSearchParams(window.location.search).get('screen')==='1')setScreenMode(true);
