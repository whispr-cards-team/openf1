import test from 'node:test';
import assert from 'node:assert/strict';
import {formatLap, formatGap, completedLaps, standings, normalizeTrack, latestAt, colorOf} from '../web/timing.js';
import {demoData,demoSessions} from '../web/demo.js';
const start=Date.parse('2025-08-31T13:00:00Z');
const lap=(number,duration,offset=0)=>({driver_number:number,lap_number:1,date_start:new Date(start+offset).toISOString(),lap_duration:duration});
const drivers=[{driver_number:1},{driver_number:4},{driver_number:81}];
test('session-replay: unfinished laps are excluded',()=>{
  const laps=[lap(1,71),lap(4,72),lap(81,null)];
  assert.deepEqual(completedLaps(laps,start+71500).map(l=>l.driver_number),[1]);
  assert.equal(completedLaps(laps,start-1).length,0);
});
test('session-timing: qualifying uses best time; race uses recorded positions',()=>{
  const data={drivers,laps:[lap(1,72),lap(4,71)],position:[{driver_number:1,position:1,date:new Date(start).toISOString()},{driver_number:4,position:2,date:new Date(start).toISOString()},{driver_number:4,position:1,date:new Date(start+100000).toISOString()}],stints:[]};
  const qualifying=standings(data,start+90000,'Qualifying');
  assert.equal(qualifying[0].driver_number,4);assert.equal(qualifying[1].delta,1);assert.equal(qualifying[2].rank,null);
  const race=standings(data,start+90000,'Race');assert.equal(race[0].driver_number,1);assert.equal(race[2].rank,null);
});
test('session-replay: future laps and weather never leak into a replay',()=>{
  const data={drivers,laps:[lap(1,72),{...lap(1,65,100000),lap_number:2}],position:[],stints:[]};
  assert.equal(standings(data,start+90000,'Practice')[0].best,72);
  assert.equal(latestAt([{date:new Date(start+100000).toISOString(),rainfall:1}],start+50000),null);
});
test('timing gaps: qualifying compares completed best laps with previous driver and leader',()=>{
  const data={drivers,laps:[lap(1,70),lap(4,71.25),lap(81,72)],position:[],stints:[]};
  const rows=standings(data,start+90000,'Qualifying');
  assert.deepEqual(rows.map(r=>[r.interval,r.gap]),[[0,0],[1.25,1.25],[.75,2]]);
  assert.equal(standings(data,start+71000,'Practice')[1].gap,null);
});
test('timing gaps: race uses only fresh recorded intervals, preserves lapped values and excludes future data',()=>{
  const data={drivers,laps:[lap(1,70),lap(4,71)],position:drivers.map((d,i)=>({...d,position:i+1,date:new Date(start).toISOString()})),stints:[],intervals:[
    {driver_number:4,date:new Date(start+80000).toISOString(),interval:1.234,gap_to_leader:1.234},
    {driver_number:4,date:new Date(start+95000).toISOString(),interval:.2,gap_to_leader:.2},
    {driver_number:81,date:new Date(start+80000).toISOString(),interval:3.5,gap_to_leader:'+1 LAP'},
  ]};
  const rows=standings(data,start+90000,'Race');
  assert.equal(rows[1].interval,1.234);assert.equal(rows[2].gap,'+1 LAP');
  assert.equal(standings(data,start+93000,'Race')[1].gap,null);
  assert.equal(standings({...data,intervals:[]},start+90000,'Race')[1].gap,null);
  assert.equal(rows[0].gap,0);
  assert.equal(formatGap('+1 LAP'),'+1L');assert.equal(formatGap('+2 LAPS'),'+2L');
  assert.equal(formatGap(1.234),'+1.23');assert.equal(formatGap(0),'+0.00');
  for(const value of [null,undefined,-1,Infinity,'garbage'])assert.equal(formatGap(value),'—');
});
test('session-timing: compound follows lap bounds',()=>{
  const data={drivers,laps:[lap(1,72)],position:[],stints:[{driver_number:1,stint_number:1,lap_start:1,lap_end:10,compound:'SOFT'},{driver_number:1,stint_number:2,lap_start:11,lap_end:20,compound:'HARD'}]};
  assert.equal(standings(data,start+90000,'Race')[0].compound,'SOFT');
});
test('timing notation rounds carries and preserves unknown values',()=>{
  assert.equal(formatLap(59.9999),'1:00.000');assert.equal(formatLap(71.042),'1:11.042');
  for(const value of [null,undefined,0,NaN,Infinity])assert.equal(formatLap(value),'—');
});
test('circuit-view: unavailable GPS is excluded; real coordinates fit the viewport',()=>{
  assert.equal(normalizeTrack([{x:0,y:0}]),null);
  const track=normalizeTrack([{x:-2000,y:-1000},{x:1000,y:-500},{x:300,y:2500}]);
  assert.equal(track.points.length,3);
  for(const [x,y] of track.points){assert.ok(x>=90&&x<=910);assert.ok(y>=65&&y<=495);}
  assert.equal(colorOf({team_colour:'" onclick="oops'}),'#a7b9cc');
});
test('demo provides all five sessions and is deterministic',()=>{
  assert.equal(demoSessions.length,5);assert.deepEqual(demoData(demoSessions[4]),demoData(demoSessions[4]));
  const rows=standings(demoData(demoSessions[4]),Date.parse(demoSessions[4].date_end),'Race');
  assert.equal(rows.length,20);assert.equal(rows[0].driver_number,4);assert.equal(rows[0].lap,32);
});

test('location replay: indexed GPS interpolates measurements at the actual replay cursor',async()=>{
  const {indexLocations,locationAt}=await import('../web/timing.js');
  const samples=indexLocations([
    {driver_number:1,date:new Date(start+1000).toISOString(),x:100,y:200},
    {driver_number:1,date:new Date(start).toISOString(),x:20,y:40},
    {driver_number:4,date:new Date(start).toISOString(),x:300,y:400},
    {driver_number:1,date:new Date(start+500).toISOString(),x:0,y:0},
  ]);
  assert.deepEqual(locationAt(samples.get(1),start+500),{x:60,y:120});
  assert.equal(locationAt(samples.get(1),start-1),null);
  assert.equal(locationAt(samples.get(1),start+6000),null);
  assert.equal(locationAt(samples.get(99),start),null);
});
test('location replay: blocks overlap for continuous playback within the API window budget',async()=>{
  const {locationWindow}=await import('../web/timing.js');
  const first=locationWindow(start,start), next=locationWindow(first.end,start);
  assert.equal(first.to-first.from,180000);
  assert.equal(next.start,first.end);
  assert.ok(next.from<first.end && first.to>next.start);
  assert.equal(locationWindow(first.end-1,start).index,first.index);
});
test('location replay: absent GPS never interpolates a car through a long outage',async()=>{
  const {indexLocations,locationAt}=await import('../web/timing.js');
  const samples=indexLocations([{driver_number:1,date:new Date(start).toISOString(),x:10,y:20},{driver_number:1,date:new Date(start+30000).toISOString(),x:1000,y:2000}]).get(1);
  assert.equal(locationAt(samples,start+1000).x,10);
  assert.equal(locationAt(samples,start+15000),null);
});

test('flags: local yellow, double yellow and clear only affect their own marshal sector',async()=>{
  const {flagsAt}=await import('../web/timing.js');
  const event=(offset,flag,scope,sector)=>({date:new Date(start+offset).toISOString(),flag,scope,sector});
  const messages=[event(1000,'YELLOW','Sector',14),event(2000,'DOUBLE YELLOW','Sector',17),event(3000,'CLEAR','Sector',14)];
  assert.equal(flagsAt(messages,start).sectors.size,0);
  assert.deepEqual([...flagsAt(messages,start+2500).sectors.keys()],[14,17]);
  assert.deepEqual([...flagsAt(messages,start+3500).sectors.keys()],[17]);
  assert.deepEqual([...flagsAt(messages,start+1500).sectors.keys()],[14]);
});
test('flags: sector clear and track clear cannot dismiss a red flag before the session resumes',async()=>{
  const {flagsAt}=await import('../web/timing.js');
  const event=(offset,flag,scope='Track',sector=null)=>({date:new Date(start+offset).toISOString(),flag,scope,sector});
  const messages=[event(1000,'RED'),event(1000,'CLEAR','Sector',11),event(2000,'CLEAR'),event(4000,'GREEN')];
  assert.ok(flagsAt(messages,start+3000).red);
  assert.equal(flagsAt(messages,start+4500).red,null);
  assert.ok(flagsAt(messages,start+1500).red);
  assert.equal(flagsAt([event(1000,'RED','Driver')],start+2000).red,null);
});
test('flags: track-wide green clears local cautions; unrelated flags do not dismiss red',async()=>{
  const {flagsAt}=await import('../web/timing.js');
  const messages=[{date:new Date(start).toISOString(),flag:'YELLOW',scope:'Sector',sector:5},{date:new Date(start+1000).toISOString(),flag:'RED',scope:'Track'},{date:new Date(start+2000).toISOString(),flag:'BLUE',scope:'Driver',driver_number:1}];
  assert.ok(flagsAt(messages,start+2500).red);
  messages.push({date:new Date(start+3000).toISOString(),flag:'GREEN',scope:'Track'});
  const green=flagsAt(messages,start+3500);assert.equal(green.red,null);assert.equal(green.sectors.size,0);
});

test('race progress: show the lap in progress and archived total, with correct finish and rewind',async()=>{
  const {lapProgress}=await import('../web/timing.js');
  const laps=[0,1,2].map(i=>({...lap(1,60,i*60000),lap_number:i+1}));
  assert.deepEqual(lapProgress(laps,start-1,true,true),{current:0,total:3});
  assert.deepEqual(lapProgress(laps,start+65000,true,true),{current:2,total:3});
  assert.deepEqual(lapProgress(laps,start+180000,true,true),{current:3,total:3});
  assert.deepEqual(lapProgress(laps,start+10000,true,true),{current:1,total:3});
  assert.equal(lapProgress(laps,start+65000,false,true).total,null);
  assert.equal(lapProgress(laps,start+65000,true,false).total,null);
  assert.equal(lapProgress([],start,true,true).total,null);
});
test('purple flag: fastest completed lap changes with replay; incomplete and future laps do not win',async()=>{
  const {fastestLapAt}=await import('../web/timing.js');
  const laps=[lap(1,72),lap(4,71,100000),lap(81,null),lap(63,70,200000)];
  assert.equal(fastestLapAt(laps,start+70000),null);
  assert.equal(fastestLapAt(laps,start+80000).driver_number,1);
  assert.equal(fastestLapAt(laps,start+180000).driver_number,4);
  assert.equal(fastestLapAt(laps,start+300000).driver_number,63);
  assert.equal(fastestLapAt(laps,start+80000).driver_number,1);
  assert.equal(fastestLapAt([lap(4,72,1000),lap(1,72)],start+80000).driver_number,1);
});

test('circuit curves round closed corners without overshooting or changing source coordinates',async()=>{
  const {circuitPath}=await import('../web/timing.js');
  const square=[[0,0],[100,0],[100,100],[0,100],[0,0]], original=structuredClone(square);
  const path=circuitPath(square,true);
  assert.ok(path.includes('Q'));assert.ok(path.endsWith(' Z'));
  const coordinates=path.match(/-?\d+(?:\.\d+)?/g).map(Number);
  assert.ok(coordinates.every(n=>n>=0&&n<=100));
  assert.deepEqual(square,original);
});
test('open circuit segments preserve their measured endpoints and tolerate missing or repeated points',async()=>{
  const {circuitPath}=await import('../web/timing.js');
  const path=circuitPath([[10,20],[10,20],[50,20],[80,60],[NaN,10]]);
  assert.ok(path.startsWith('M10.00,20.00'));
  assert.ok(path.endsWith('L80.00,60.00'));
  assert.ok(!path.includes('NaN'));assert.ok(!path.endsWith('Z'));
  assert.equal(circuitPath([]),'');
});

test('circuit straights stay exactly straight instead of becoming one long curve',async()=>{
  const {circuitPath}=await import('../web/timing.js');
  const straight=circuitPath([[0,50],[100,50],[400,50],[1000,50]]);
  assert.ok(!straight.includes('Q'));
  assert.ok(straight.endsWith('L1000.00,50.00'));
  const circuit=circuitPath([[0,0],[1000,0],[1000,100],[0,100]],true);
  let cursor=null;const straights=[];
  for(const match of circuit.matchAll(/([MLQ])([^MLQZ]+)/g)){
    const numbers=match[2].match(/-?\d+(?:\.\d+)?/g).map(Number);
    const end=numbers.slice(-2);
    if(match[1]==='L'&&cursor){
      assert.ok(cursor[0]===end[0]||cursor[1]===end[1],'Straight edges must remain parallel to the source');
      straights.push(Math.hypot(end[0]-cursor[0],end[1]-cursor[1]));
    }
    cursor=end;
  }
  assert.ok(straights.filter(length=>length>=970).length>=2,'Both long straights must retain almost their full length');
  assert.ok(circuit.includes('Q'),'The bends still have rounded joins');
});

test('driver sectors use only measured S1–S3 and hide unfinished or missing sectors',async()=>{
  const {sectorTimes}=await import('../web/timing.js');
  const measured={...lap(4,73),duration_sector_1:22.123,duration_sector_2:28.456,duration_sector_3:22.421,duration_sector_5:9};
  assert.deepEqual(sectorTimes(measured,start+22000),[null,null,null]);
  assert.deepEqual(sectorTimes(measured,start+23000),[22.123,null,null]);
  assert.deepEqual(sectorTimes(measured,start+51000),[22.123,28.456,null]);
  assert.deepEqual(sectorTimes(measured,start+73000),[22.123,28.456,22.421]);
  assert.deepEqual(sectorTimes({...measured,duration_sector_2:null},start+73000),[22.123,null,22.421]);
  assert.deepEqual(sectorTimes({...measured,duration_sector_2:null},start+60000),[22.123,null,null]);
  assert.deepEqual(sectorTimes(undefined,start),[null,null,null]);
});
test('attack projection needs three clean shared laps, real gaps and enough remaining race distance',async()=>{
  const {attackEstimate}=await import('../web/timing.js');
  const data={drivers:drivers.slice(0,2),laps:[...Array(3)].flatMap((_,i)=>[{...lap(1,73,i*73000),lap_number:i+1},{...lap(4,72,i*72000),lap_number:i+1}]),position:[{driver_number:1,position:1,date:new Date(start).toISOString()},{driver_number:4,position:2,date:new Date(start).toISOString()}],stints:[],race_control:[],intervals:[{driver_number:4,date:new Date(start+215000).toISOString(),interval:5,gap_to_leader:5}]};
  const at=start+220000;
  const project=(changed=data,total=50)=>attackEstimate(changed,standings(changed,at,'Race'),4,at,total);
  assert.equal(project().status,'closing');assert.equal(project().gain,1);assert.equal(project().laps,4);
  assert.equal(project(data,6).status,'beyond-race');
  assert.equal(project({...data,intervals:[]}).status,'unavailable');
  assert.equal(project({...data,intervals:[{...data.intervals[0],gap_to_leader:'+1 LAP'}]}).status,'unavailable');
  assert.equal(project({...data,intervals:[{...data.intervals[0],interval:.9,gap_to_leader:.9}]}).status,'close');
  assert.equal(project({...data,laps:data.laps.map(l=>l.driver_number===4?{...l,is_pit_out_lap:true}:l)}).status,'insufficient');
  assert.equal(project({...data,race_control:[{date:new Date(start+219000).toISOString(),flag:'RED',scope:'Track'}]}).status,'neutralized');
  assert.equal(project({...data,race_control:[{date:new Date(start+219000).toISOString(),category:'SafetyCar',message:'SAFETY CAR DEPLOYED'}]}).status,'neutralized');
  assert.equal(project({...data,laps:data.laps.map(l=>l.driver_number===4?{...l,lap_duration:73}:l)}).status,'not-closing');
  assert.equal(project({...data,laps:data.laps.filter(l=>l.lap_number!==1)}).status,'insufficient');
  // A future pit-out lap must not alter an earlier projection.
  assert.equal(project({...data,laps:[...data.laps,{...lap(4,80,230000),lap_number:4,is_pit_out_lap:true}]}).status,'closing');
  assert.equal(attackEstimate(data,standings(data,at,'Race'),1,at).status,'leader');
});

test('recorded circuit requires a complete loop with dense chronological GPS and rejects jumps',async()=>{
  const {recordedTrack}=await import('../web/timing.js');
  const points=Array.from({length:121},(_,i)=>({date:new Date(start+i*500).toISOString(),x:500+300*Math.cos(i*Math.PI/60),y:500+200*Math.sin(i*Math.PI/60)}));
  assert.equal(recordedTrack([...points].reverse(),start,start+60000).length,121);
  assert.equal(recordedTrack(points.slice(20),start,start+60000),null);
  assert.equal(recordedTrack(points.slice(0,80),start,start+60000),null);
  assert.equal(recordedTrack(points.filter((_,i)=>i<50||i>60),start,start+60000),null);
  assert.equal(recordedTrack(points.map((p,i)=>i===60?{...p,x:100000}:p),start,start+60000),null);
  assert.equal(recordedTrack(points.slice(0,20),start,start+60000),null);
});
test('circuit smoothing removes subpixel straight noise and bends meet with continuous tangents',async()=>{
  const {circuitPath}=await import('../web/timing.js');
  const straight=circuitPath([[0,0],[20,.2],[40,-.2],[60,.1],[80,0],[100,0]]);
  assert.equal(straight,'M0.00,0.00 L100.00,0.00');
  const circle=Array.from({length:73},(_,i)=>[100*Math.cos(i*Math.PI/36),100*Math.sin(i*Math.PI/36)]);
  const path=circuitPath(circle,true);let cursor=null,lastTangent=null,curves=0;
  for(const match of path.matchAll(/([MLQ])([^MLQZ]+)/g)) {
    const values=match[2].match(/-?\d+(?:\.\d+)?/g).map(Number),end=values.slice(-2);
    if(match[1]==='L'&&cursor)assert.ok(Math.hypot(end[0]-cursor[0],end[1]-cursor[1])<=.02,'Dense bend pieces must meet rather than retain straight chords');
    if(match[1]==='Q') {
      const control=values.slice(0,2),incoming=[control[0]-cursor[0],control[1]-cursor[1]];
      if(lastTangent){const length=Math.hypot(...lastTangent)*Math.hypot(...incoming);assert.ok((incoming[0]*lastTangent[0]+incoming[1]*lastTangent[1])/length>.999,'Shared curve endpoints must have matching tangent directions');}
      lastTangent=[end[0]-control[0],end[1]-control[1]];curves++;
    }
    cursor=end;
  }
  assert.ok(curves>=12);
});
test('smoothed circuit remains within the road stroke around its measured source',async()=>{
  const {circuitPath}=await import('../web/timing.js');
  const distance=(p,a,b)=>{const dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;const t=length?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/length)):0;return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);};
  for(const angle of [10,30,60,90,120,160])for(const length of [20,60,79,81,200]) {
    const radians=angle*Math.PI/180;
    const source=[[-200,0],[0,0],[length*Math.cos(radians),length*Math.sin(radians)],[length*Math.cos(radians)+200,length*Math.sin(radians)]];
    let cursor=null;
    for(const match of circuitPath(source).matchAll(/([MLQ])([^MLQZ]+)/g)) {
      const values=match[2].match(/-?\d+(?:\.\d+)?/g).map(Number),end=values.slice(-2);
      if(cursor)for(let step=0;step<=100;step++) {
        const t=step/100,c=values.slice(0,2);
        const point=match[1]==='Q'?[0,1].map(i=>(1-t)**2*cursor[i]+2*t*(1-t)*c[i]+t*t*end[i]):[0,1].map(i=>cursor[i]+t*(end[i]-cursor[i]));
        const deviation=Math.min(...source.slice(1).map((b,i)=>distance(point,source[i],b)));
        assert.ok(deviation<=6.65,`Rounding must stay inside its measured geometry budget: ${deviation}`);
      }
      cursor=end;
    }
  }
});

test('yellow flags translate source locations to the three measured timing sectors',async()=>{
  const {timingSectorGeometry,mapFlagSectors,timingFlagSectors,raceControlText}=await import('../web/timing.js');
  const points=Array.from({length:121},(_,i)=>({date:new Date(start+i*1000).toISOString(),x:500+300*Math.cos(i*Math.PI/60),y:500+300*Math.sin(i*Math.PI/60)}));
  const measured={...lap(4,120),duration_sector_1:30,duration_sector_2:50,duration_sector_3:40};
  const geometry=timingSectorGeometry(points,measured);
  assert.ok(Math.abs(geometry.ranges[0][1]-.25)<.0001);assert.ok(Math.abs(geometry.ranges[1][1]-2/3)<.0001);
  const markers=Array.from({length:12},(_,i)=>({number:i+1,trackPosition:{x:points[i*10].x,y:points[i*10].y}}));
  const mapping=mapFlagSectors(points,geometry,markers);
  assert.equal(mapping.size,12);
  assert.deepEqual(timingFlagSectors({scope:'Sector',sector:5},mapping),[2]);
  assert.deepEqual(timingFlagSectors({scope:'Sector',sector:9},mapping),[3]);
  assert.deepEqual(timingFlagSectors({scope:'TimingSector',sector:1},mapping),[1]);
  assert.deepEqual(timingFlagSectors({scope:'TimingSector',sector:5},mapping),[]);
  assert.equal(raceControlText({scope:'Sector',sector:5,flag:'DOUBLE YELLOW',message:'DOUBLE YELLOW IN TRACK SECTOR 5'},mapping),'Dubbel geel — sector 2');
  assert.equal(raceControlText({scope:'Sector',sector:5,flag:'YELLOW',message:'YELLOW IN TRACK SECTOR 5'},new Map()),'Gele vlag — sector onbekend');
  assert.equal(mapFlagSectors(points,geometry,markers.map(m=>({...m,trackPosition:{x:1e6,y:1e6}}))).size,0);
  assert.equal(timingSectorGeometry(points,{...measured,duration_sector_1:null}),null);
  // Timing-sector boundaries come from covered GPS distance, not thirds or elapsed-time ratios.
  const variable=points.map((p,i)=>({...p,date:new Date(start+(i<60?i/2:30+(i-60)*1.5)*1000).toISOString()}));
  const uneven=timingSectorGeometry(variable,measured);
  assert.ok(Math.abs(uneven.ranges[0][1]-.5)<.001);
});
