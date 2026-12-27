'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { extract, MODEL_VERSION } = require('../src/lib/rl/extract');
const { X, Y, Z, BOOST_PADS } = require('../src/lib/rl/field');
const parser = path.join(__dirname,'../vendor/rrrocket/rrrocket.exe');
const fixtures = ['duo.replay','standard.replay'];
const eventTypes = new Set(['shot','save','epicSave','assist','demo','aerialGoal','backwardsGoal','bicycleGoal','longGoal','turtleGoal','poolShot','lowFive','highFive','other',
  'aerialHit','bicycleHit','center','clear','flipReset']);

function positions(values) {
  for (let i = 0; i < values.length; i += 3) {
    const xyz = values.slice(i,i+3);
    if (xyz[0] === null) { assert.deepEqual(xyz,[null,null,null]); continue; }
    xyz.forEach(v => assert.ok(Number.isInteger(v)));
    assert.ok(Math.abs(xyz[0]) <= X+1000, `x ${xyz[0]}`);
    // Goal interiors extend behind the normal goal line; goal explosions can lift cars.
    assert.ok(Math.abs(xyz[1]) <= Y+1500, `y ${xyz[1]}`);
    assert.ok(xyz[2] >= -200 && xyz[2] <= Z+1000, `z ${xyz[2]}`);
  }
}

test('standard field contains 34 unique pads and six full boost pads', () => {
  assert.equal(BOOST_PADS.length,34);
  assert.equal(new Set(BOOST_PADS.map(p => `${p.x},${p.y}`)).size,34);
  assert.equal(BOOST_PADS.filter(p => p.big).length,6);
  assert.deepEqual(BOOST_PADS.filter(p => p.big).map(p => [Math.abs(p.x),Math.abs(p.y)]).sort(),
    [[3072,4096],[3072,4096],[3072,4096],[3072,4096],[3584,0],[3584,0]].sort());
});

for (const [index,fixture] of fixtures.entries()) test(`real ${index === 0 ? '2v2' : '3v3'} replay: ${fixture}`, {skip:(!fs.existsSync(parser) && 'rrrocket.exe is missing') || (!fs.existsSync(path.join(__dirname,'fixtures',fixture)) && 'replay fixture is not in the repository')}, () => {
  const file = path.join(__dirname,'fixtures',fixture);
  const j = JSON.parse(execFileSync(parser,['-n',file],{maxBuffer:100*1024*1024,windowsHide:true}));
  const m = extract(j,{file}), h = j.properties, n = m.tracks.t.length;
  assert.equal(m.v,MODEL_VERSION); assert.equal(m.v,7); assert.ok(m.replayEnd >= m.tracks.t.at(-1) - 0.2 && m.replayEnd > m.duration);
  assert.equal(m.id,h.Id); assert.equal(m.guid,h.MatchGUID); assert.equal(m.file,file);
  assert.equal(m.map,h.MapName); assert.equal(m.matchType,h.MatchType);
  assert.ok(Number.isFinite(Date.parse(m.date)));
  assert.equal(m.teamSize,index === 0 ? 2 : 3); assert.equal(m.duration,h.TotalSecondsPlayed);
  assert.equal(typeof m.overtime,'boolean');
  assert.ok(m.overtimeStart === null || Number.isFinite(m.overtimeStart) && m.overtimeStart >= 0 && m.overtimeStart <= j.network_frames.frames.at(-1).time);
  assert.equal(m.overtime, m.overtimeStart != null);
  assert.ok(m.playlist === null || Number.isInteger(m.playlist.id) && typeof m.playlist.name === 'string' &&
    typeof m.playlist.ranked === 'boolean' && typeof m.playlist.category === 'string');
  assert.ok(m.region === null || typeof m.region === 'string');
  assert.equal(typeof m.forfeit,'boolean');
  assert.deepEqual(m.score,[h.Team0Score || 0,h.Team1Score || 0]);
  assert.ok([null,0,1].includes(m.winner));
  assert.deepEqual(m.players.slice(0,h.PlayerStats.length).map(p => p.name),h.PlayerStats.map(p => p.Name));
  assert.equal(new Set(m.players.map(p => p.id)).size,m.players.length);
  for (const [i,p] of m.players.slice(0,h.PlayerStats.length).entries()) {
    const hp = h.PlayerStats[i];
    assert.equal(p.team,hp.Team); assert.equal(p.bot,!!hp.bBot);
    for (const key of ['score','goals','assists','saves','shots']) assert.equal(p[key],hp[key[0].toUpperCase()+key.slice(1)] || 0);
    assert.ok(['Epic','Steam','PS4','XboxOne','Switch','Unknown'].includes(p.platform));
    assert.ok(p.id.includes(':')); assert.ok(p.car === null || typeof p.car === 'string');
  }
  assert.equal(m.goals.length,h.Goals.length);
  for (let team=0;team<2;team++) assert.equal(m.goals.filter(g => g.team === team).length,m.score[team]);
  for (const [i,g] of m.goals.entries()) {
    assert.equal(g.frame,h.Goals[i].frame); assert.equal(g.team,h.Goals[i].PlayerTeam);
    assert.equal(m.players.find(p => p.id === g.scorer)?.name,h.Goals[i].PlayerName);
    assert.equal(g.t,j.network_frames.frames[g.frame].time);
    assert.ok(g.ballSpeed === null || g.ballSpeed >= 0);
    assert.ok(g.assister === null || m.players.some(p => p.id === g.assister));
  }
  assert.equal(m.tracks.hz,10); assert.ok(n > 100);
  for (let i=0;i<n;i++) assert.ok(Math.abs(m.tracks.t[i]-i/10)<1e-8);
  assert.equal(m.tracks.ball.length,3*n); positions(m.tracks.ball);
  for (const p of m.players) {
    const tr = m.tracks.cars[p.id], s = m.full[p.id];
    assert.equal(tr.p.length,3*n); positions(tr.p);
    for (const k of ['yaw','boost','ss']) assert.equal(tr[k].length,n);
    const inHeader = h.PlayerStats.some(hp => hp.Name === p.name);
    if (inHeader) { assert.ok(tr.p.some(v => v !== null)); assert.ok(tr.boost.some(v => v !== null)); }
    for (const b of tr.boost) assert.ok(b === null || Number.isInteger(b) && b >= 0 && b <= 100);
    for (const yaw of tr.yaw) assert.ok(yaw === null || Number.isInteger(yaw) && Math.abs(yaw) <= 180);
    for (const ss of tr.ss) assert.ok(ss === 0 || ss === 1);
    for (const value of Object.values(s)) assert.ok(Number.isFinite(value) && value >= 0);
    if (inHeader) { assert.ok(s.timePlayed > 0); assert.ok(s.distance > 0); }
    assert.ok(Math.abs(s.timeGround+s.timeLowAir+s.timeHighAir-s.timePlayed)<1e-5);
    for (const k of ['timeZeroBoost','timeFullBoost','timeSupersonic']) assert.ok(s[k] <= s.timePlayed+1e-6);
    assert.equal(s.bigPads,m.pickups.filter(e => e.player === p.id && e.big).length);
    assert.equal(s.smallPads,m.pickups.filter(e => e.player === p.id && !e.big).length);
  }
  const demos = m.events.filter(e => e.type === 'demo');
  assert.ok(demos.length > 0 && demos.every(e => e.victim && e.victim !== e.player && m.players.some(p => p.id === e.victim)));
  for (const e of demos) assert.ok(!demos.some(o => o !== e && o.victim === e.victim && o.player === e.player && Math.abs(o.t-e.t) < 3));
  for (const e of m.events) { assert.ok(eventTypes.has(e.type)); assert.equal(typeof e.raw,'string'); }
  for (const {pad,big} of m.pickups) assert.ok(BOOST_PADS.some(p => p.x === pad?.[0] && p.y === pad[1] && p.big === big));
  for (const list of [m.events,m.touches,m.pickups,m.kickoffs]) for (const e of list) {
    assert.equal(e.t,j.network_frames.frames[e.frame].time);
    if (e.player != null) assert.ok(m.players.some(p => p.id === e.player));
  }
  assert.ok(m.touches.length > 0); assert.ok(m.pickups.length > 0); assert.ok(m.kickoffs.length > 0);
  assert.ok(Buffer.byteLength(JSON.stringify(m)) < 1500000);
});

test('sampling holds prior state; deleted actor ids can respawn as another class', () => {
  const objects = ['TAGame.Default__PRI_TA','Archetypes.Car.Car_Default','Archetypes.Ball.Ball_Default',
    'Engine.PlayerReplicationInfo:PlayerName','Engine.Pawn:PlayerReplicationInfo','TAGame.RBActor_TA:ReplicatedRBState',
    'TAGame.GameEvent_TA:ReplicatedStateName'];
  const spawn = (actor_id,object_id,x=0) => ({actor_id,object_id,initial_trajectory:{location:{x,y:0,z:17}}});
  const update = (actor_id,object_id,attribute) => ({actor_id,object_id,attribute});
  const frame = (time,new_actors=[],updated_actors=[],deleted_actors=[]) => ({time,delta:0.15,new_actors,updated_actors,deleted_actors});
  const j = {properties:{PlayerStats:[{Name:'Bot',Team:0,bBot:true}]},objects,names:['Active'],network_frames:{frames:[
    frame(0,[spawn(0,0),spawn(1,1)],[update(0,3,{String:'Bot'}),update(1,4,{ActiveActor:{active:true,actor:0}}),update(0,6,{Int:0})]),
    frame(0.15,[],[update(1,5,{RigidBody:{location:{x:100,y:0,z:17},linear_velocity:{x:100,y:0,z:0}}})]),
    frame(0.3,[],[],[1]), frame(0.45,[spawn(1,2,900)])
  ]}};
  const original = JSON.stringify(j), m = extract(j);
  assert.equal(JSON.stringify(j),original,'extract must not mutate parser output');
  assert.deepEqual(m.tracks.cars['name:Bot'].p,[0,0,17,0,0,17,100,0,17,null,null,null,null,null,null]);
  assert.deepEqual(m.tracks.ball.slice(-3),[null,null,null]);
  assert.ok(Math.abs(m.full['name:Bot'].timePlayed-0.3)<1e-8);
});

test('PRI identity resolves a goal alias without changing the header player list', () => {
  const j = {properties:{PlayerStats:[{Name:'ScoreboardName',Team:1,Platform:{value:'OnlinePlatform_Epic'},PlayerID:{fields:{EpicAccountId:'account'}}}],
    Goals:[{frame:0,PlayerName:'InGameAlias',PlayerTeam:1}],Team1Score:1},
    objects:['TAGame.Default__PRI_TA','Engine.PlayerReplicationInfo:PlayerName','Engine.PlayerReplicationInfo:UniqueId'],
    network_frames:{frames:[{time:0,delta:0,new_actors:[{actor_id:1,object_id:0}],deleted_actors:[],updated_actors:[
      {actor_id:1,object_id:1,attribute:{String:'InGameAlias'}},
      {actor_id:1,object_id:2,attribute:{UniqueId:{remote_id:{Epic:'account'}}}}
    ]}]}};
  const m = extract(j);
  assert.equal(m.goals[0].scorer,'epic:account');
  assert.equal(m.players[0].name,'ScoreboardName');
});

test('periodic actor snapshots do not duplicate stat increments or occupied pad pickups', () => {
  const objects = ['TAGame.Default__PRI_TA','Archetypes.Car.Car_Default','Engine.PlayerReplicationInfo:PlayerName',
    'Engine.Pawn:PlayerReplicationInfo','TAGame.PRI_TA:MatchShots','TAGame.VehiclePickup_TA:NewReplicatedPickupData',
    'stadium.PersistentLevel.VehiclePickup_Boost_TA_0'];
  const actor = (actor_id,object_id) => ({actor_id,object_id,initial_trajectory:{location:{x:10,y:-4230,z:17}}});
  const u = (actor_id,object_id,attribute) => ({actor_id,object_id,attribute});
  const initial = [u(0,2,{String:'Bot'}),u(1,3,{ActiveActor:{active:true,actor:0}})];
  const pickup = u(2,5,{PickupNew:{instigator:1,picked_up:1}});
  const j = {properties:{PlayerStats:[{Name:'Bot',Team:0,bBot:true}]},objects,network_frames:{frames:[
    {time:0,delta:0,new_actors:[actor(0,0),actor(1,1),actor(2,6)],updated_actors:[...initial,u(0,4,{Int:0})]},
    {time:0.1,delta:0.1,updated_actors:[u(0,4,{Int:1}),pickup]},
    {time:0.2,delta:0.1,new_actors:[actor(0,0),actor(1,1),actor(2,6)],updated_actors:[...initial,u(0,4,{Int:1}),pickup]},
    {time:0.3,delta:0.1,updated_actors:[u(0,4,{Int:2})]}
  ]}};
  const m = extract(j);
  assert.equal(m.events.filter(e => e.type === 'shot').length,2);
  assert.deepEqual(m.pickups,[{t:0.1,frame:1,player:'name:Bot',big:false,pad:[0,-4240]}]);
  assert.equal(m.full['name:Bot'].smallPads,1);
});


test('first stat counter sighting emits 0->1 only; stat-feed awards get a player; regulationEnd is the first clock 0', () => {
  const objects = ['TAGame.Default__PRI_TA','Engine.PlayerReplicationInfo:PlayerName','TAGame.PRI_TA:MatchSaves','TAGame.PRI_TA:MatchShots',
    'Archetypes.GameEvent.GameEvent_Soccar','TAGame.GameEvent_Soccar_TA:ReplicatedStatEvent','StatEvents.Events.EpicSave','StatEvents.Events.AerialGoal',
    'TAGame.GameEvent_Soccar_TA:SecondsRemaining'];
  const u = (actor_id,object_id,attribute) => ({actor_id,object_id,attribute});
  const feed = o => u(9,5,{StatEvent:{unknown1:false,object_id:o}});
  const j = {properties:{PlayerStats:[{Name:'A',Team:0,bBot:true},{Name:'B',Team:0,bBot:true}],Goals:[{frame:3,PlayerName:'B',PlayerTeam:0}],Team0Score:1},objects,network_frames:{frames:[
    {time:0,delta:0,new_actors:[{actor_id:0,object_id:0},{actor_id:1,object_id:0},{actor_id:9,object_id:4}],updated_actors:[u(0,1,{String:'A'}),u(1,1,{String:'B'}),u(9,8,{Int:3}),u(1,3,{Int:4})]},
    {time:1,delta:1,updated_actors:[u(0,2,{Int:1}),feed(6),u(9,8,{Int:1})]},
    {time:2,delta:1,updated_actors:[u(0,2,{Int:1}),u(9,8,{Int:0})]},
    {time:3,delta:1,updated_actors:[feed(7),u(9,8,{Int:0})]}
  ]}};
  const m = extract(j), ev = t => m.events.filter(e => e.type === t);
  assert.equal(ev('save').length,1); assert.equal(ev('save')[0].player,'name:A');
  assert.equal(ev('shot').length,0,'a first sighting above 1 is a baseline, not events');
  assert.equal(ev('epicSave')[0].player,'name:A');
  assert.equal(ev('aerialGoal')[0].player,'name:B'); assert.equal(m.goals[0].scorer,'name:B');
  assert.equal(m.regulationEnd,2);
});

test('overtime starts at the first true network flag, including repeated snapshots', () => {
  const frame = (time, value) => ({time, updated_actors:[{actor_id:1,object_id:0,attribute:{Boolean:value}}]});
  const json = {objects:['TAGame.GameEvent_Soccar_TA:bOverTime'],network_frames:{frames:[frame(0,false),frame(310,true),frame(320,true)]}};
  const m = extract(json);
  assert.equal(m.overtimeStart,310); assert.equal(m.overtime,true);
  json.network_frames.frames = [frame(0,false)];
  assert.equal(extract(json).overtimeStart,null); assert.equal(extract(json).overtime,false);
});

test('playlist metadata uses the network playlist and region, with header GUID precedence', () => {
  const objects = ['ProjectX.GRI_X:ReplicatedGamePlaylist','ProjectX.GRI_X:ReplicatedServerRegion','ProjectX.GRI_X:MatchGUID',
    'TAGame.GameEvent_Team_TA:MaxTeamSize'];
  const updated_actors = [{Int:11},{String:'EU'},{String:'network'},{Int:2}]
    .map((attribute,object_id) => ({actor_id:1,object_id,attribute}));
  const j = {properties:{MatchGUID:'header'},objects,network_frames:{frames:[{time:0,updated_actors}]}};
  const ranked = extract(j);
  assert.deepEqual(ranked.playlist,{id:11,name:'Ranked Doubles',ranked:true,category:'doubles'});
  assert.equal(ranked.region,'EU'); assert.equal(ranked.guid,'header');
  delete j.properties.MatchGUID;
  for (const [id,name,category] of [[2,'Doubles','doubles'],[6,'Private Match','private'],[22,'Tournament','tournament'],
    [34,'Tournament','tournament'],[43,'Heatseeker Doubles','heatseeker'],[999,'Playlist 999','doubles']]) {
    updated_actors[0].attribute.Int = id;
    const m = extract(j);
    assert.deepEqual(m.playlist,{id,name,ranked:false,category});
    assert.equal(m.guid,'network');
  }
  updated_actors.pop();
  assert.equal(extract(j).playlist.category,'other');
});

test('forfeit requires a started regulation match with time still on the clock', () => {
  const objects = ['TAGame.GameEvent_TA:ReplicatedStateName','TAGame.GameEvent_Soccar_TA:SecondsRemaining',
    'TAGame.GameEvent_Soccar_TA:bOverTime'];
  const frame = (time, values) => ({time,updated_actors:values.map(([object_id,attribute]) => ({actor_id:1,object_id,attribute}))});
  const countdown = frame(0,[[0,{Int:0}],[1,{Int:300}]]);
  const active = frame(1,[[0,{Int:1}]]);
  const earlyEnd = frame(100,[[1,{Int:201}],[0,{Int:2}]]);
  const clockZero = frame(304,[[1,{Int:0}],[0,{Int:2}]]);
  const overtimeEnd = frame(330,[[2,{Boolean:true}],[1,{Int:25}],[0,{Int:2}]]);
  const forfeit = frames => extract({objects,names:['Countdown','Active','PostGoalScored'],network_frames:{frames}}).forfeit;
  assert.equal(forfeit([countdown,active,earlyEnd]),true);
  assert.equal(forfeit([countdown]),false);
  assert.equal(forfeit([countdown,active,clockZero]),false);
  assert.equal(forfeit([countdown,active,overtimeEnd]),false);
  assert.equal(forfeit([active]),false);
});

test('PRI mechanics report final counters and emit deltas without replaying a snapshot baseline', () => {
  const stats = ['MatchAerialHits','MatchBicycleHits','MatchCenters','MatchClears','MatchFirstTouches','MatchFlipResets','Dodges','SelfDemolitions'];
  const objects = ['TAGame.Default__PRI_TA','Engine.PlayerReplicationInfo:PlayerName',...stats.map(k => `TAGame.PRI_TA:${k}`)];
  const spawn = [{actor_id:1,object_id:0}], name = {actor_id:1,object_id:1,attribute:{String:'Bot'}};
  const update = (object_id, Int) => ({actor_id:1,object_id,attribute:{Int}});
  const j = {properties:{PlayerStats:[{Name:'Bot',bBot:true}]},objects,network_frames:{frames:[
    {time:0,new_actors:spawn,updated_actors:[name,...[1,0,0,1,2,4,8,1].map((n,i) => update(i+2,n))]},
    {time:1,new_actors:spawn,updated_actors:[name,update(2,1),update(7,4)]},
    {time:2,updated_actors:[update(2,3),update(3,1),update(4,1),update(7,5)]}
  ]}};
  const m = extract(j), pri = m.players[0].pri;
  assert.deepEqual([pri.aerialHits,pri.bicycleHits,pri.centers,pri.clears,pri.firstTouches,pri.flipResets,pri.dodges,pri.selfDemos],
    [3,1,1,1,2,5,8,1]);
  const event = (type,frame,index) => ({type,t:frame,frame,player:'name:Bot',raw:stats[index]});
  assert.deepEqual(m.events,[event('aerialHit',0,0),event('clear',0,3),event('aerialHit',2,0),event('aerialHit',2,0),
    event('bicycleHit',2,1),event('center',2,2),event('flipReset',2,5)]);
});

test('PRI settings resolve party IDs and camera links and weight ping, distraction and ball cam by time', () => {
  const objects = ['TAGame.Default__PRI_TA','TAGame.Default__CameraSettingsActor_TA','Archetypes.Car.Car_Default',
    'Engine.PlayerReplicationInfo:PlayerName','Engine.PlayerReplicationInfo:UniqueId','Engine.Pawn:PlayerReplicationInfo',
    'TAGame.CameraSettingsActor_TA:PRI','TAGame.CameraSettingsActor_TA:ProfileSettings','TAGame.CameraSettingsActor_TA:bUsingSecondaryCamera',
    'TAGame.PRI_TA:PartyLeader','TAGame.PRI_TA:SteeringSensitivity','TAGame.PRI_TA:Title','TAGame.PRI_TA:ClubID',
    'TAGame.PRI_TA:ClientLoadouts','Engine.PlayerReplicationInfo:Ping','TAGame.PRI_TA:bIsDistracted'];
  const actor = (actor_id,object_id) => ({actor_id,object_id,initial_trajectory:{location:{x:0,y:0,z:17}}});
  const u = (actor_id,object_id,attribute) => ({actor_id,object_id,attribute});
  const link = {ActiveActor:{active:true,actor:1}};
  const leader = {system_id:1,remote_id:{Steam:'76561190000000001'},local_id:0};
  const camera = {fov:110,height:100,angle:-4,distance:270,stiffness:0.4,swivel:6,transition:1.2};
  const j = {properties:{PlayerStats:[{Name:'Follower',Team:1},{Name:'Leader',Team:1,Platform:{value:'OnlinePlatform_Steam'},
    PlayerID:{fields:{Uid:leader.remote_id.Steam}}}]},objects,names:['Test_Title'],network_frames:{frames:[
    {time:0,delta:0,new_actors:[actor(1,0),actor(2,0),actor(3,1),actor(4,2)],updated_actors:[
      u(1,9,{PartyLeader:leader}),u(3,7,{CamSettings:{...camera,free_look_speed:3}}),u(3,8,{Boolean:true}),u(3,6,link),
      u(1,10,{Float:1.85}),u(1,11,{Int:0}),u(1,12,{Int64:'9007199254740993'}),
      u(1,13,{TeamLoadout:{blue:{body:23},orange:{body:403}}}),u(1,14,{Byte:4}),u(1,15,{Boolean:true}),
      u(1,3,{String:'Follower'}),u(2,4,{UniqueId:leader}),u(2,9,{PartyLeader:leader}),u(4,5,link)]},
    {time:1,delta:1,deleted_actors:[4],updated_actors:[u(1,14,{Byte:8})]},
    {time:3,delta:2,new_actors:[actor(4,2)],updated_actors:[u(4,5,link),u(3,8,{Boolean:false}),u(1,15,{Boolean:false})]},
    {time:6,delta:3}
  ]}};
  const m = extract(j), [follower,captain] = m.players;
  assert.equal(follower.pri.partyLeader,captain.id);
  assert.equal(captain.pri.partyLeader,captain.id);
  assert.equal(follower.pri.ping,(16+32*5)/6);
  assert.equal(follower.pri.distractedSec,3);
  assert.equal(follower.pri.ballCamPct,25);
  assert.deepEqual(follower.pri.camera,camera);
  assert.deepEqual([follower.pri.steering,follower.pri.title,follower.pri.clubId,follower.pri.carBody],
    [1.85,'Test_Title','9007199254740993',403]);
  assert.equal(captain.pri.ballCamPct,null);
  j.network_frames.frames.at(-1).updated_actors = [u(1,9,{PartyLeader:{remote_id:{Epic:'missing'}}})];
  assert.equal(extract(j).players[0].pri.partyLeader,null);
});

test('missing match attributes and bot PRI fields use their documented defaults', () => {
  const m = extract({properties:{PlayerStats:[{Name:'Bot',bBot:true}]}});
  assert.deepEqual([m.playlist,m.region,m.guid,m.forfeit],[null,null,null,false]);
  assert.deepEqual(m.players[0].pri,{aerialHits:0,bicycleHits:0,centers:0,clears:0,firstTouches:0,flipResets:0,dodges:0,selfDemos:0,
    ping:null,partyLeader:null,steering:null,title:null,clubId:null,carBody:null,camera:null,ballCamPct:null,distractedSec:0});
});

for (const [property, variant] of [['ReplicatedDemolish','Demolish'],['ReplicatedDemolishExtended','DemolishExtended'],['ReplicatedDemolishGoalExplosion','DemolishFx']]) {
  test(`${property} resolves car PRIs, keeps absent bots and drops feed/respawn duplicates`, () => {
    const objects = ['TAGame.Default__PRI_TA','Archetypes.Car.Car_Default','Engine.PlayerReplicationInfo:PlayerName',
      'Engine.Pawn:PlayerReplicationInfo',`TAGame.Car_TA:${property}`,'TAGame.GameEvent_Soccar_TA:ReplicatedStatEvent',
      'StatEvents.Events.Demolish','Engine.PlayerReplicationInfo:bBot','Engine.PlayerReplicationInfo:Team','Archetypes.Teams.Team1'];
    const u = (actor_id,object_id,attribute) => ({actor_id,object_id,attribute});
    const active = actor => ({active:true,actor}), inactive = {active:false,actor:-1};
    const data = {attacker:variant === 'Demolish' ? 10 : active(10),victim:variant === 'Demolish' ? 11 : active(11),attacker_pri:active(1)};
    const demo = u(11,4,{[variant]:data}), feed = u(9,5,{StatEvent:{object_id:6}});
    const initial = [u(1,2,{String:'A'}),u(2,2,{String:'DepartedBot'}),u(2,7,{Boolean:true}),u(2,8,{ActiveActor:active(3)}),
      u(10,3,{ActiveActor:active(1)}),u(11,3,{ActiveActor:active(2)})];
    const j = {properties:{PlayerStats:[{Name:'A',Team:0,bBot:true}]},objects,network_frames:{frames:[
      {time:0,new_actors:[{actor_id:1,object_id:0},{actor_id:2,object_id:0},{actor_id:3,object_id:9},
        {actor_id:10,object_id:1},{actor_id:11,object_id:1},{actor_id:9,object_id:5}],updated_actors:initial},
      {time:1,updated_actors:[u(11,3,{ActiveActor:inactive}),demo,feed]},
      {time:1.1,updated_actors:[demo,feed]},
      {time:3,updated_actors:[demo]},
      {time:5,updated_actors:[u(11,3,{ActiveActor:active(2)}),demo]},
      {time:9,updated_actors:[u(11,4,{[variant]:{attacker:inactive,attacker_pri:inactive,victim:active(11)}})]}
    ]}};
    const original = JSON.stringify(j), m = extract(j), demos = m.events.filter(e => e.type === 'demo');
    assert.equal(JSON.stringify(j),original);
    assert.deepEqual(demos.map(e => [e.t,e.player,e.victim]), [[1,'name:A','name:DepartedBot'],[5,'name:A','name:DepartedBot']]);
    assert.equal(m.events.length,2);
    const bot = m.players.find(p => p.id === 'name:DepartedBot');
    assert.equal(bot.bot,true); assert.equal(bot.team,1);
    assert.equal(m.tracks.cars[bot.id].p.length,m.tracks.t.length*3);
    assert.ok(m.tracks.cars[bot.id].p.slice(0,30).every(v => v === null));
  });
}
