import type { IndexedTask } from "./workspace-service";
import { isOpenAction, isOpenObjective } from "./capture-action-bridge";
import { whenTarget, type WhenTarget } from "./bulk-when";
import type { TaskStatus } from "@fjg/task-core";

export interface PlannerCard {
  target:WhenTarget; due:string; status:TaskStatus; people:string[]; parent:string; minutes?:number; kind:"Objective"|"Action";
}
export const localDay=(date:Date)=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
export function moveDay(date:Date,days:number):Date{const result=new Date(date);result.setDate(result.getDate()+days);return result;}
export const weekStart=(date:Date)=>moveDay(date,-((date.getDay()+6)%7));
export const weekDays=(date:Date)=>Array.from({length:7},(_,i)=>localDay(moveDay(weekStart(date),i)));
export function plannerCards(tasks:readonly IndexedTask[]):PlannerCard[]{
  return tasks.filter(t=>!t.archived&&isOpenObjective(t.record)).flatMap(t=>{
    const r=t.record;
    return [{target:whenTarget(t),due:r.due||"",status:r.status,people:r.people||[],parent:r.project,kind:"Objective" as const},
      ...r.subtasks.filter(isOpenAction).map(a=>({target:whenTarget(t,a),due:a.due||"",status:a.status,people:a.people||[],parent:r.title,minutes:a.estimated_minutes,kind:"Action" as const}))];
  }).sort((a,b)=>(a.due||"9999").localeCompare(b.due||"9999")||a.target.title.localeCompare(b.target.title));
}
export function groupPlanner(cards:readonly PlannerCard[], days:readonly string[]){
  return {unplanned:cards.filter(c=>!c.target.prior), earlier:cards.filter(c=>c.target.prior&&c.target.prior<days[0]),
    later:cards.filter(c=>c.target.prior>days[days.length-1]), days:days.map(day=>({day,cards:cards.filter(c=>c.target.prior===day)}))};
}
