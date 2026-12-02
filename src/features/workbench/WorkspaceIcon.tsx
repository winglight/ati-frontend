import type {CSSProperties} from 'react';

const paths: Record<string,string> = {
  minimize:'M5 18h14',
  desk:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  strategies:'m3 7 9-5 9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5',
  orders:'M5 3h14v18H5zM8 7h8M8 11h8M8 15h5',
  screeners:'M20 20l-5-5M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0',
  calendar:'M4 5h16v16H4zM8 2v6M16 2v6M4 11h16M8 15h2M14 15h2',
  reports:'M3 3v18h18M6 15l5-6 4 3 6-7',
  risk:'m12 2 9 4v6c0 5-9 10-9 10S3 17 3 12V6zM8 12l3 3 5-6',
  settings:'M3 6h18M3 12h18M3 18h18M7 3v6M16 9v6M10 15v6',
  help:'M12 11v6M12 7h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  mobile:'M7 2h10v20H7zM11 18h2',
  arrow:'M19 12H5m6-6-6 6 6 6',
  account:'m3 8 9-6 9 6M4 9h16v12H4zM8 12v5M12 12v5M16 12v5',
  warning:'m12 3 10 18H2zM12 9v5M12 17h.01',
  circleCheck:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM7 12l3 3 7-7',
  circleMinus:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM7 12h10',
  activity:'M2 12h5l3-8 4 16 3-8h5',
  ai:'M7 7h10v10H7zM9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4M10 10h4v4h-4z',
  market:'M5 3v18M2 7h6v8H2zM17 3v18M14 9h6v8h-6z',
  notifications:'M5 17h14l-2-3V9a5 5 0 0 0-10 0v5zM10 21h4M12 2v2',
  refresh:'M20 8a8 8 0 1 0 0 8M20 3v5h-5',
  download:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  filter:'M4 4h16l-6 7v7l-4 2v-9z',
  plus:'M12 5v14M5 12h14',
  edit:'m14 6 4 4M5 19l4-1L20 7l-4-4L5 14z',
  pause:'M9 5v14M15 5v14',
  play:'m8 5 12 7-12 7z',
  trash:'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7M14 10v7',
  eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  more:'M4 12h.01M12 12h.01M20 12h.01',
};

export default function WorkspaceIcon({name,size=18,style}:{name:string;size?:number;style?:CSSProperties}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={style}><path d={paths[name]??paths.orders}/></svg>;
}

