
import { syncSeriesData } from './updateSeriesData';
const assert=(value:unknown,message:string)=>{if(!value)throw new Error(message);};
type Point={time:import('lightweight-charts').UTCTimestamp;value:number};
let sets=0,updates=0;
const series={
 setData(points:Point[]){sets++;for(const point of points)Object.assign(point,{_internal_originalTime:point.time});},
 update(point:Point){updates++;Object.assign(point,{_internal_originalTime:point.time});}
};
let data:Point[]|undefined;
const first=[{time:1 as Point['time'],value:2},{time:2 as Point['time'],value:3}];
data=syncSeriesData<Point>(series,first,data);
for(let n=0;n<1000;n++) data=syncSeriesData<Point>(series,[{time:1 as Point['time'],value:2},{time:2 as Point['time'],value:4+n}],data);
assert(sets===1 && updates===1000,'library point mutation cannot cause historical reset');
assert(!('_internal_originalTime' in first[0]),'caller data is immutable');
data=syncSeriesData<Point>(series,[{time:1 as Point['time'],value:20},{time:2 as Point['time'],value:1003}],data);
assert(sets===2,'genuine history correction still resets');
data=syncSeriesData<Point>(series,[],data);
assert(sets===3,'clearing dataset is applied');
syncSeriesData<Point>(series,[],data);assert(sets===3,'repeated empty snapshot no-op');
console.log('Series incremental snapshots resist library mutation and retain historical corrections');

type Daily={time:import('lightweight-charts').BusinessDay;value:number};
let dailySets=0,dailyUpdates=0;
const dailySeries={setData(_data:Daily[]){dailySets++;},update(_data:Daily){dailyUpdates++;}};
const daily=[{time:{year:2026,month:10,day:28},value:1}];
let dailyPrevious=syncSeriesData<Daily>(dailySeries,daily,undefined);
daily[0].value=2;
dailyPrevious=syncSeriesData<Daily>(dailySeries,[{time:{year:2026,month:10,day:28},value:2}],dailyPrevious);
assert(dailySets===1 && dailyUpdates===1,'equivalent BusinessDay objects compare semantically and caller mutation cannot corrupt history');
dailyPrevious=syncSeriesData<Daily>(dailySeries,[{time:{year:2026,month:10,day:28},value:2},{time:{year:2026,month:10,day:29},value:3}],dailyPrevious);
assert(dailySets===1 && dailyUpdates===2,'daily append is incremental');
