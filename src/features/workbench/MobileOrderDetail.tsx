import {wt, useWorkbenchLocale} from '@i18n/workbench';
import { useEffect, useState } from 'react';
import OrderDetailModal from '@components/modals/OrderDetailModal';
import { getOrder } from '@services/ordersApi';
import { useAppDispatch } from '@store/hooks';
import { cancelOrderById } from '@store/thunks/orders';
import { useAuthenticatedScope } from '../../hooks/useAuthenticatedScope';
import type { OrderItem } from '@features/dashboard/types';
export default function MobileOrderDetail({orderId, onClose}: {orderId: string; onClose: () => void}) {
  useWorkbenchLocale();
  const dispatch = useAppDispatch();
  const {getToken, scopeKey} = useAuthenticatedScope();
  const [order, setOrder] = useState<OrderItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setOrder(null); setError(null); setLoading(true);
    const token = getToken();
    if (!token) { setLoading(false); setError(wt("当前会话不可用")); return; }
    void getOrder(token, orderId).then((value) => {if(active) setOrder(value);})
      .catch((reason) => {if(active) setError(reason instanceof Error ? reason.message : String(reason));})
      .finally(() => {if(active) setLoading(false);});
    return () => {active = false;};
  }, [orderId, scopeKey, getToken]);
  return <OrderDetailModal open order={order} error={error} loading={loading} onClose={onClose} onCancel={(value) => {if(window.confirm(wt('确认撤销 {{symbol}} 订单 #{{id}}？已成交部分不会撤回。',{symbol:value.symbol,id:value.id}))) void dispatch(cancelOrderById({id:value.id,adapterId:value.adapterId,adapterOrderId:value.adapterOrderId,clientOrderId:value.clientOrderId}));}} />;
}
