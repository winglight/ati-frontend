import {createContext, useContext, useLayoutEffect, type ReactNode, type Dispatch, type SetStateAction} from 'react';
import {useLocation} from 'react-router-dom';
export interface WorkspacePageState {path: string; scope: Record<string, string | number | null>; accountDetails?: ReactNode}
export const WorkspacePageContext = createContext<{
  copilotEnabled: boolean; copilotOpen: boolean; setCopilotOpen: Dispatch<SetStateAction<boolean>>;
  setPageState: Dispatch<SetStateAction<WorkspacePageState | null>>;
}>({copilotEnabled:false, copilotOpen:false, setCopilotOpen:()=>{}, setPageState:()=>{}});
export const useWorkspacePage = () => useContext(WorkspacePageContext);
/** A visible page contributes context; the shell owns the common header. */
export function useWorkspacePageHeader(scope: Record<string, string | number | null>, accountDetails?: ReactNode) {
  const {pathname} = useLocation();
  const {setPageState} = useWorkspacePage();
  useLayoutEffect(() => {
    setPageState({path:pathname, scope, accountDetails});
    return () => setPageState(null);
  }, [pathname, scope, accountDetails, setPageState]);
}
