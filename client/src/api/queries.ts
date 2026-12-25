import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import type {
  Inspection,
  VisitDevice,
  Act,
  ActBrief,
  CalendarEvent,
  ReminderSettings,
  ActInput,
  AdvanceOrderInput,
  Analytics,
  AnalyticsMasterDetail,
  ClientDetail,
  Branch,
  Contact,
  ContactHit,
  Client,
  CloseTasksInput,
  CustomerCompany,
  CustomerOrder,
  CustomerOrderDetail,
  CustomerTask,
  CompanySettings,
  DashboardData,
  ClientReport,
  Device,
  DeviceVisit,
  ServiceLog,
  DeviceWork,
  MonthlyReport,
  Dictionaries,
  IntakeResult,
  Me,
  NotificationItem,
  OrderDetail,
  OrderListItem,
  Paged,
  ReassignOrderInput,
  ReopenOrderInput,
  StepBackOrderInput,
  TaskDetail,
  TaskKind,
  TaskListItem,
  TransferTaskInput,
  ServicePlan,
  PurchaseClientHit,
  PurchaseDetail,
  PurchaseItem,
  VisitsData,
  UserBrief,
  WorkSettings,
} from '@sd/shared';
import { api, qs } from './http';

export const keys = {
  me: ['me'] as const,
  dictionaries: ['dictionaries'] as const,
  settings: ['settings'] as const,
  users: ['users'] as const,
  dashboard: ['dashboard'] as const,
  orders: (f?: object) => ['orders', f ?? {}] as const,
  order: (id: number) => ['order', id] as const,
  clients: (f?: object) => ['clients', f ?? {}] as const,
  client: (id: number) => ['client', id] as const,
  clientDevices: (id: number) => ['clientDevices', id] as const,
  tasks: (f?: object) => ['tasks', f ?? {}] as const,
  task: (id: number) => ['task', id] as const,
  notifications: ['notifications'] as const,
  acts: (f?: object) => ['acts', f ?? {}] as const,
  act: (id: number) => ['act', id] as const,
  customerTasks: ['customerTasks'] as const,
  customerOrders: ['customerOrders'] as const,
  customerOrder: (id: number) => ['customerOrder', id] as const,
  customerCompany: ['customerCompany'] as const,
};

/** Какие запросы сбрасывать, когда сервер сообщил «изменилось X». */
export const SCOPE_KEYS: Record<string, string[]> = {
  orders: ['orders', 'order', 'cartridgeModels', 'dashboard', 'customerOrders', 'customerOrder', 'deviceWorks', 'deviceVisits', 'clientWorks', 'report'],
  tasks: ['tasks', 'task', 'dashboard', 'order', 'customerTasks', 'visits', 'taskKinds'],
  clients: ['clients', 'client', 'cartridgeModels', 'branches', 'deviceWorks', 'deviceVisits', 'clientWorks', 'report', 'clientDevices', 'clientInspections', 'visitDevices', 'servicePlan', 'servicePlans', 'visits'],
  dashboard: ['dashboard'],
  dictionaries: ['dictionaries'],
  acts: ['acts', 'act', 'order'],
  events: ['events'],
  purchases: ['purchases', 'purchase'],
};

export interface MeResponse {
  user: Me;
  csrfToken: string;
  appName: string;
}

export const useDictionaries = () =>
  useQuery({ queryKey: keys.dictionaries, queryFn: () => api.get<Dictionaries>('/dictionaries'), staleTime: 5 * 60_000 });

export const useSettings = () =>
  useQuery({
    queryKey: keys.settings,
    queryFn: () => api.get<{ company: CompanySettings; work: WorkSettings }>('/settings'),
    staleTime: 10 * 60_000,
  });

export const useUsers = () =>
  useQuery({ queryKey: keys.users, queryFn: () => api.get<UserBrief[]>('/users'), staleTime: 5 * 60_000 });

export const useDeviceWorks = (deviceId: number | null) =>
  useQuery({
    queryKey: ['deviceWorks', deviceId],
    queryFn: () => api.get<DeviceWork[]>(`/devices/${deviceId}/works`),
    enabled: Boolean(deviceId),
  });

export const useDeviceVisits = (deviceId: number | null) =>
  useQuery({
    queryKey: ['deviceVisits', deviceId],
    queryFn: () => api.get<DeviceVisit[]>(`/devices/${deviceId}/orders`),
    enabled: Boolean(deviceId),
  });

export const useClientWorks = (clientId: number, enabled = true) =>
  useQuery({
    queryKey: ['clientWorks', clientId],
    queryFn: () => api.get<DeviceWork[]>(`/clients/${clientId}/works`),
    enabled,
  });

export const useContacts = (clientId: number | null, q = '', enabled = true) =>
  useQuery({
    queryKey: ['contacts', clientId, q],
    queryFn: () => api.get<Contact[]>(`/clients/${clientId}/contacts${q ? `?q=${encodeURIComponent(q)}` : ''}`),
    enabled: enabled && Boolean(clientId),
    placeholderData: keepPreviousData,
  });

/** Модели картриджей, которые у организации уже проходили. */
export const useCartridgeModels = (clientId: number | null, type?: string) =>
  useQuery({
    queryKey: ['cartridgeModels', clientId, type ?? ''],
    queryFn: () => api.get<{ model: string; count: number }[]>(`/clients/${clientId}/cartridge-models${type ? `?type=${encodeURIComponent(type)}` : ''}`),
    enabled: Boolean(clientId),
  });

export const useBranches = (clientId: number | null, enabled = true) =>
  useQuery({
    queryKey: ['branches', clientId],
    queryFn: () => api.get<Branch[]>(`/clients/${clientId}/branches`),
    enabled: enabled && Boolean(clientId),
  });

export const useContactSearch = (q: string, enabled = true) =>
  useQuery({
    queryKey: ['contactSearch', q],
    queryFn: () => api.get<ContactHit[]>(`/contacts/search?q=${encodeURIComponent(q)}`),
    enabled: enabled && q.length >= 2,
    placeholderData: keepPreviousData,
  });

export const useDeviceComponents = (deviceId: number | null) =>
  useQuery({
    queryKey: ['deviceComponents', deviceId],
    queryFn: () => api.get<Device[]>(`/devices/${deviceId}/components`),
    enabled: Boolean(deviceId),
  });

export const useAnalytics = (month: string, compare: string, span: number) =>
  useQuery({
    queryKey: ['analytics', month, compare, span],
    queryFn: () => api.get<Analytics>(`/analytics?month=${month}&compare=${compare}&span=${span}`),
    placeholderData: keepPreviousData,
  });

export const useMasterWorks = (userId: number | null, month: string) =>
  useQuery({
    queryKey: ['analytics', 'master', userId, month],
    queryFn: () => api.get<AnalyticsMasterDetail>(`/analytics/master/${userId}?month=${month}`),
    enabled: Boolean(userId),
  });

export const useMonthlyReport = (month: string) =>
  useQuery({
    queryKey: ['report', month],
    queryFn: () => api.get<MonthlyReport>(`/reports/monthly?month=${month}`),
    placeholderData: keepPreviousData,
  });

export const useServiceLog = (periodQuery: string) =>
  useQuery({
    queryKey: ['report', 'service-log', periodQuery],
    queryFn: () => api.get<ServiceLog>(`/reports/service-log?${periodQuery}`),
    placeholderData: keepPreviousData,
  });

export const useClientReport = (clientId: number | null, month: string) =>
  useQuery({
    queryKey: ['report', 'client', clientId, month],
    queryFn: () => api.get<ClientReport>(`/reports/client/${clientId}?month=${month}`),
    enabled: Boolean(clientId),
  });

export const useTaskKinds = () =>
  useQuery({ queryKey: ['taskKinds'], queryFn: () => api.get<TaskKind[]>('/task-kinds'), staleTime: 60_000 });

export const useDashboard = () =>
  useQuery({ queryKey: keys.dashboard, queryFn: () => api.get<DashboardData>('/dashboard'), refetchInterval: 120_000 });

export interface OrderFilters {
  q?: string;
  stage?: number | '';
  responsible?: number | '';
  mine?: boolean;
  kind?: string;
  overdue?: boolean;
  issued?: string;
  sort?: string;
  client?: number;
  branch?: number;
  /** cartridge — только картриджи, equipment — вся остальная техника. */
  type?: 'cartridge' | 'equipment';
  limit?: number;
}

export const useOrders = (f: OrderFilters = {}, enabled = true) =>
  useQuery({
    queryKey: keys.orders(f),
    queryFn: () => api.get<OrderListItem[]>(`/orders${qs(f as Record<string, string>)}`),
    placeholderData: keepPreviousData,
    enabled,
  });

export const useOrder = (id: number) =>
  useQuery({ queryKey: keys.order(id), queryFn: () => api.get<OrderDetail>(`/orders/${id}`), enabled: id > 0 });

export const useClients = (f: { q?: string; kind?: string; limit?: number; offset?: number } = {}, enabled = true) =>
  useQuery({
    queryKey: keys.clients(f),
    queryFn: () => api.get<Paged<Client>>(`/clients${qs(f)}`),
    placeholderData: keepPreviousData,
    enabled,
  });

export const useClient = (id: number) =>
  useQuery({ queryKey: keys.client(id), queryFn: () => api.get<ClientDetail>(`/clients/${id}`), enabled: id > 0 });

export const useClientDevices = (id: number | null | undefined) =>
  useQuery({
    queryKey: keys.clientDevices(id ?? 0),
    queryFn: () => api.get<Device[]>(`/clients/${id}/devices`),
    enabled: Boolean(id),
  });

export interface TaskFilters {
  scope?: 'mine' | 'created' | 'control' | 'watching' | 'all' | 'confirm';
  status?: 'open' | 'done' | 'any';
  q?: string;
  assignee?: number | '';
  overdue?: boolean;
  from?: string;
  to?: string;
  order?: number;
  client?: number | '';
}

export const useTasks = (f: TaskFilters = {}, enabled = true) =>
  useQuery({
    queryKey: keys.tasks(f),
    queryFn: () => api.get<TaskListItem[]>(`/tasks${qs(f as Record<string, string>)}`),
    placeholderData: keepPreviousData,
    enabled,
  });

export const useTask = (id: number | null) =>
  useQuery({ queryKey: keys.task(id ?? 0), queryFn: () => api.get<TaskDetail>(`/tasks/${id}`), enabled: Boolean(id) });

export const useNotifications = () =>
  useQuery({
    queryKey: keys.notifications,
    queryFn: () => api.get<{ items: NotificationItem[]; unread: number }>('/notifications?limit=60'),
    refetchInterval: 5 * 60_000,
  });

/** Отмечает уведомления об этой задаче или заявке прочитанными, когда человек её открыл. */
export function useMarkSeen(link: string | null) {
  const notes = useNotifications();
  const qc = useQueryClient();
  const unseen = Boolean(link && notes.data?.items.some((n) => !n.isRead && n.link === link));
  useEffect(() => {
    if (!link || !unseen) return;
    api
      .post('/notifications/read', { link })
      .then(() => qc.invalidateQueries({ queryKey: ['notifications'] }))
      .catch(() => {});
  }, [link, unseen, qc]);
}

export const useReminders = () => useQuery({ queryKey: ['reminders'], queryFn: () => api.get<ReminderSettings>('/me/reminders') });

export const useCalendarEvents = (from: string, to: string) =>
  useQuery({
    queryKey: ['events', from, to],
    queryFn: () => api.get<CalendarEvent[]>(`/calendar-events${qs({ from, to })}`),
    placeholderData: keepPreviousData,
  });

export const useActs = (f: { order?: number } = {}) =>
  useQuery({ queryKey: keys.acts(f), queryFn: () => api.get<ActBrief[]>(`/acts${qs(f)}`) });

export const useAct = (id: number) =>
  useQuery({ queryKey: keys.act(id), queryFn: () => api.get<Act>(`/acts/${id}`), enabled: id > 0 });


export const useCustomerTasks = () =>
  useQuery({ queryKey: keys.customerTasks, queryFn: () => api.get<CustomerTask[]>('/customer/tasks') });

export const useCustomerOrders = () =>
  useQuery({ queryKey: keys.customerOrders, queryFn: () => api.get<CustomerOrder[]>('/customer/orders') });

export const useCustomerOrder = (id: number, enabled: boolean) =>
  useQuery({
    queryKey: keys.customerOrder(id),
    queryFn: () => api.get<CustomerOrderDetail>(`/customer/orders/${id}`),
    enabled,
  });

export const useCustomerCompany = () =>
  useQuery({
    queryKey: keys.customerCompany,
    queryFn: () => api.get<CustomerCompany>('/customer/company'),
    staleTime: 10 * 60_000,
  });

export const useClientInspections = (clientId: number) =>
  useQuery({
    queryKey: ['clientInspections', clientId],
    queryFn: () => api.get<Inspection[]>(`/clients/${clientId}/inspections`),
    enabled: clientId > 0,
  });

/** Техника клиента в выезде: у каждого компьютера и принтера свой бланк проверки. */
export const useVisitDevices = (taskId: number | null) =>
  useQuery({
    queryKey: ['visitDevices', taskId],
    queryFn: () => api.get<VisitDevice[]>(`/tasks/${taskId}/visit-devices`),
    enabled: Boolean(taskId),
  });

export const useServicePlan = (clientId: number) =>
  useQuery({
    queryKey: ['servicePlan', clientId],
    queryFn: () => api.get<{ plan: ServicePlan | null }>(`/clients/${clientId}/service-plan`),
    enabled: clientId > 0,
  });

export const useVisits = (f: { assignee?: string; status?: 'open' | 'done' }) =>
  useQuery({
    queryKey: ['visits', f],
    queryFn: () => api.get<VisitsData>(`/visits${qs(f as Record<string, string>)}`),
    placeholderData: keepPreviousData,
  });

/** Инвалидация после изменений, чтобы списки и карточки обновились сразу. */
export function useInvalidate() {
  const qc = useQueryClient();
  return (...roots: string[]) => Promise.all(roots.map((r) => qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === r })));
}

export function useAdvanceOrder(orderId: number) {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (input: AdvanceOrderInput) => api.post(`/orders/${orderId}/advance`, input as any),
    onSuccess: () => inv('orders', 'order', 'tasks', 'dashboard', 'client'),
  });
}

/** Просроченный этап: сотрудник просит директора подтвердить закрытие (запрос уходит по задаче текущего этапа). */
export function useRequestOrderClose(orderId: number) {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (comment: string) => api.post(`/orders/${orderId}/close-request`, { comment }),
    onSuccess: () => inv('orders', 'order', 'tasks', 'task', 'dashboard'),
  });
}

export interface BulkIssueResult {
  done: number[];
  failed: { id: number; message: string }[];
}

/** Выдача нескольких готовых заявок за раз: каждая закрывается своим запросом, ошибка одной не мешает остальным. */
export function useBulkIssue() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: async (input: { orderIds: number[]; finalStageId: number; responsibleId: number }): Promise<BulkIssueResult> => {
      const result: BulkIssueResult = { done: [], failed: [] };
      for (const id of input.orderIds) {
        try {
          await api.post(`/orders/${id}/advance`, {
            toStageId: input.finalStageId,
            responsibleId: input.responsibleId,
            dueAt: null,
            comment: null,
            declined: false,
            deviceReturned: true,
          } as any);
          result.done.push(id);
        } catch (e) {
          result.failed.push({ id, message: (e as Error).message });
        }
      }
      return result;
    },
    onSettled: () => inv('orders', 'order', 'tasks', 'dashboard', 'client'),
  });
}

export function useReassignOrder(orderId: number) {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (input: ReassignOrderInput) => api.post(`/orders/${orderId}/reassign`, input as any),
    onSuccess: () => inv('orders', 'order', 'tasks', 'dashboard'),
  });
}

export function useStepBackOrder(orderId: number) {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (input: StepBackOrderInput) => api.post(`/orders/${orderId}/stepback`, input as any),
    onSuccess: () => inv('orders', 'order', 'tasks', 'dashboard', 'client'),
  });
}

export function useReopenOrder(orderId: number) {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (input: ReopenOrderInput) => api.post(`/orders/${orderId}/reopen`, input as any),
    onSuccess: () => inv('orders', 'order', 'tasks', 'dashboard', 'client'),
  });
}

export function useCloseTasks() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (input: CloseTasksInput) => api.post<{ closed: number[]; skipped: number[]; needConfirm: number[]; blocked?: { id: number; message: string; need?: string }[] }>('/tasks/close', input as any),
    onSuccess: () => inv('tasks', 'task', 'dashboard', 'order', 'client'),
  });
}

export function useTransferTask(id: number) {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (input: TransferTaskInput) => api.post<{ ok: true; requested: boolean }>(`/tasks/${id}/transfer`, input as any),
    onSuccess: () => inv('tasks', 'task', 'dashboard', 'order', 'orders'),
  });
}

export function useSaveAct(id?: number) {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: (input: ActInput) => (id ? api.put<Act>(`/acts/${id}`, input as any) : api.post<Act>('/acts', input as any)),
    onSuccess: () => inv('acts', 'act', 'order', 'client'),
  });
}

export type { IntakeResult };

export const usePurchases = (scope: 'mine' | 'all') =>
  useQuery({
    queryKey: ['purchases', scope],
    queryFn: () => api.get<PurchaseItem[]>(`/purchases${qs({ scope })}`),
    placeholderData: keepPreviousData,
  });

export const usePurchase = (id: number | null) =>
  useQuery({
    queryKey: ['purchase', id],
    queryFn: () => api.get<PurchaseDetail>(`/purchases/${id}`),
    enabled: Boolean(id),
  });

export const usePurchaseClients = (q: string) =>
  useQuery({
    queryKey: ['purchaseClients', q],
    queryFn: () => api.get<PurchaseClientHit[]>(`/purchases/clients${qs({ q })}`),
    enabled: q.length >= 2,
    placeholderData: keepPreviousData,
  });
