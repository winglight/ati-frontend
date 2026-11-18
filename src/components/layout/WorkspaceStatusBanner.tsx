import GlobalHaltBanner from '@features/dashboard/components/GlobalHaltBanner';
import {useAppSelector} from '@store/hooks';
import {useAuthenticatedScope} from '../../hooks/useAuthenticatedScope';
export default function WorkspaceStatusBanner() {
  const token = useAppSelector(state=>state.auth.token);
  const accountId = useAppSelector(state=>state.brokerRuntime.profiles.find(profile=>profile.profileId===state.brokerRuntime.activeProfileId)?.brokerAccountId ?? null);
  const {scopeKey,getToken} = useAuthenticatedScope();
  return <GlobalHaltBanner withSessionNotice token={token} brokerAccountId={accountId} sessionScope={scopeKey} tokenProvider={getToken}/>;
}
