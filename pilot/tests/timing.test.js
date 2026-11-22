import test from 'node:test';
import assert from 'node:assert/strict';
import {formatLap, completedLaps, standings, normalizeTrack, latestAt, colorOf} from '../web/timing.js';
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
