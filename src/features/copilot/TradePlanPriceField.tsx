import ticket from './TradePlans.module.css';

export default function PriceField({id,label,value,suggestions,disabled,onChange}:{id:string;label:string;value:string;suggestions?:string[];disabled:boolean;onChange:(value:string)=>void}){
  return <label className={ticket.field}>
    {label}
    <input type="text" aria-label={label} list={suggestions?.length ? id+'-list' : undefined}
      inputMode="decimal" pattern="[0-9]+([.][0-9]+)?" required value={value} disabled={disabled}
      onChange={event=>onChange(event.target.value)} />
    {suggestions?.length ? <datalist id={id+'-list'}>{[...new Set(suggestions)].map(price=><option key={price} value={price}/>)}</datalist> : null}
  </label>;
}
