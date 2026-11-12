/** Tab-scoped request recovery. Never stores a credential, role, or API header. */
export class CopilotSessionMap<V> extends Map<string,V>{
  constructor(private storageKey:string,private valid:(value:unknown)=>value is V,private restore?:(value:V)=>V){
    super();
    try{
      const raw=sessionStorage.getItem(storageKey);
      if(!raw||raw.length>2*1024*1024)return;
      const entries:unknown=JSON.parse(raw);
      if(!Array.isArray(entries))return;
      for(const item of entries.slice(-256)){
        if(Array.isArray(item)&&item.length===2&&typeof item[0]==='string'&&item[0].length<=16000&&valid(item[1]))Map.prototype.set.call(this,item[0],restore?restore(item[1]):item[1]);
      }
    }catch{/* Storage can be unavailable in private/embedded browsing. */}
  }
  private persist(){
    try{if(this.size)sessionStorage.setItem(this.storageKey,JSON.stringify([...this]));else sessionStorage.removeItem(this.storageKey);}catch{/* Durable server history remains authoritative. */}
  }
  override set(key:string,value:V){super.set(key,value);this.persist();return this;}
  override delete(key:string){const removed=super.delete(key);this.persist();return removed;}
  override clear(){super.clear();this.persist();}
}
