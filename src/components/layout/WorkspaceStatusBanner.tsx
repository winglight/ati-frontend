import GlobalHaltBanner from '@features/dashboard/components/GlobalHaltBanner';
import {useAppSelector} from '@store/hooks';
import {useAuthenticatedScope} from '../../hooks/useAuthenticatedScope';
export default function WorkspaceStatusBanner() {
  const token = useAppSelector(state=>state.auth.token);
  const accountId = useAppSelector(state=>state.brokerRuntime.profiles.find(profile=>profile.profileId===state.brokerRuntime.activeProfileId)?.brokerAccountId ?? null);
  const revision = useAppSelector(state=>state.notifications.items.filter(item=>item.event==='GLOBAL_TRADING_HALTED').map(item=>`${item.id}:${item.timestamp}`).sort().join('|'));
  const {scopeKey,getToken} = useAuthenticatedScope();
  return <GlobalHaltBanner withSessionNotice token={token} brokerAccountId={accountId} revision={revision} sessionScope={scopeKey} tokenProvider={getToken}/>;
}
