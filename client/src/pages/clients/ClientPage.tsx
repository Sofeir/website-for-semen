import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Building2,
  GitMerge,
  CalendarCheck,
  FileText,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Printer,
  Save,
  Trash2,
  UserRound,
  Users,
} from 'lucide-react';
import { formatPhone, inspectionKindOf, type Branch, type Contact, type FleetRowDto, isCartridgeType } from '@sd/shared';
import { useAuth } from '@/app/auth';
import { useConfirm } from '@/ui/Confirm';
import { api, ApiError } from '@/api/http';
import { useBranches, useClient, useContacts, useInvalidate } from '@/api/queries';
import { fmtWhen } from '@/lib/dates';
import { useDocumentTitle } from '@/lib/hooks';
import { AttachHint, AttachmentList, UploadButton } from '@/components/Attachments';
import { BackLink } from '@/components/BackLink';
import { MergeClientSheet } from '@/components/MergeClientSheet';
import { ClientFormSheet } from '@/components/ClientFormSheet';
import { BranchFormSheet } from '@/components/BranchFormSheet';
import { ContactFormSheet, contactLine } from '@/components/ContactPicker';
import { DeviceAddSheet } from '@/components/DeviceAddSheet';
import { DeviceJournalSheet } from '@/components/DeviceJournalSheet';
import { RefillSheet } from '@/components/RefillSheet';
import { InspectionsCard } from '@/components/InspectionsCard';
import { FleetEditor, emptyFleetRow, fleetTotals } from '@/components/FleetEditor';
import { OrderRow } from '@/components/OrderRow';
import { ServicePlanCard } from '@/components/ServicePlanCard';
import { TaskFormSheet } from '@/components/TaskFormSheet';
import { TaskRow } from '@/components/TaskRow';
import { TaskSheet } from '@/components/TaskSheet';
import { Button, ButtonLink, IconButton } from '@/ui/Button';
import { Input, Select } from '@/ui/Form';
import { Card, CardHead, EmptyState, ErrorBox, Pill, Spinner, Tabs } from '@/ui/Display';
import { useToast } from '@/ui/Toast';
import s from './ClientPage.module.css';
import { DocLink } from '@/components/FileViewer';

type Tab = 'orders' | 'devices' | 'cartridges' | 'branches' | 'people' | 'docs' | 'tasks' | 'fleet' | 'service';

export default function ClientPage() {
  const id = Number(useParams().id);
  const q = useClient(id);
  const c = q.data;
  const { can } = useAuth();
  const inv = useInvalidate();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [merging, setMerging] = useState(false);
  const [params] = useSearchParams();
  const [tab, setTab] = useState<Tab>(params.get('tab') === 'service' ? 'service' : 'orders');
  const [taskId, setTaskId] = useState<number | null>(null);
  const [fleet, setFleet] = useState<FleetRowDto[]>([]);
  const [savingFleet, setSavingFleet] = useState(false);
  const [visit, setVisit] = useState(false);
  const [addDevice, setAddDevice] = useState(false);
  const [journalFor, setJournalFor] = useState<number | null>(null);
  const [refillOpen, setRefillOpen] = useState(false);
  const people = useContacts(id, '', true);
  const branches = useBranches(id, c?.kind === 'legal');
  const [branchForm, setBranchForm] = useState<{ open: boolean; branch: Branch | null }>({ open: false, branch: null });
  const [branchFilter, setBranchFilter] = useState('');
  const [orderQuery, setOrderQuery] = useState('');
  const [orderKind, setOrderKind] = useState<'all' | 'repair' | 'cartridge'>('all');
  const [branchTask, setBranchTask] = useState<Branch | null>(null);
  const [makingBranch, setMakingBranch] = useState(false);
  const [contactForm, setContactForm] = useState<{ open: boolean; contact: Contact | null }>({ open: false, contact: null });
  useDocumentTitle(c?.name ?? 'Клиент');

  useEffect(() => {
    if (c) setFleet(c.fleet.length ? c.fleet : [emptyFleetRow()]);
  }, [c]);

  const removeClient = async () => {
    const ok = await confirm({
      title: 'Удалить клиента?',
      body: `Клиент «${c?.name}» исчезнет вместе с его техникой и записями работ. Удалить можно только клиента без заявок. Вернуть его будет нельзя.`,
      confirm: 'Удалить',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.del(`/clients/${id}`);
      inv('clients', 'client', 'tasks');
      toast.success('Клиент удалён');
      navigate('/clients');
    } catch (e) {
      toast.error('Не получилось удалить', (e as ApiError).message);
    }
  };

  if (q.isLoading) return <Spinner />;
  if (q.isError || !c) return <ErrorBox error={q.error} />;

  const legal = c.kind === 'legal';
  const active = c.orders.filter((o) => !o.issuedAt);
  const oq = orderQuery.trim().toLowerCase();
  const visibleOrders = c.orders.filter(
    (o) =>
      (!branchFilter || String(o.branchId ?? 0) === branchFilter) &&
      (orderKind === 'all' || (orderKind === 'cartridge') === isCartridgeType(o.deviceType)) &&
      (!oq || [o.number, o.deviceTitle, o.serial, o.fault].some((v) => v?.toLowerCase().includes(oq))),
  );
  const totals = fleetTotals(c.fleet);
  const canPeople = legal && can('clients.edit');

  const removeBranch = async (b: Branch) => {
    const ok = await confirm({
      title: `Удалить филиал «${b.name}»?`,
      body: b.ordersCount
        ? `Заявки (${b.ordersCount}) останутся у «${c.name}», но без филиала.`
        : 'Заявок у этого филиала нет.',
      confirm: 'Удалить',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.del(`/branches/${b.id}`);
      inv('branches', 'orders', 'order', 'client');
      toast.success('Филиал удалён');
    } catch (e) {
      toast.error('Не получилось', (e as ApiError).message);
    }
  };

  const removeContact = async (contact: Contact) => {
    try {
      await api.del(`/contacts/${contact.id}`);
      inv('contacts', 'order', 'orders');
      toast.success('Сотрудник удалён');
    } catch (e) {
      toast.error('Не получилось', (e as ApiError).message);
    }
  };

  const asPerson = async (contact: Contact) => {
    try {
      const r = await api.post<{ id: number }>(`/contacts/${contact.id}/person`);
      inv('contacts', 'clients');
      toast.success('Карточка частного клиента готова', 'Личную технику принимайте на неё.');
      navigate(`/clients/${r.id}`);
    } catch (e) {
      toast.error('Не получилось', (e as ApiError).message);
    }
  };

  const saveFleet = async () => {
    setSavingFleet(true);
    try {
      await api.put(`/clients/${c.id}/fleet`, { rows: fleet.filter((r) => r.department.trim()) });
      toast.success('Чек-лист сохранён');
      inv('client');
    } catch (e) {
      toast.error('Не сохранилось', (e as ApiError).message);
    } finally {
      setSavingFleet(false);
    }
  };

  // Картриджи копятся десятками и тонут среди техники: у них своя вкладка.
  const cartridges = c.devices.filter((d) => isCartridgeType(d.deviceType));
  const equipment = c.devices.filter((d) => !isCartridgeType(d.deviceType));
  const deviceList = (list: typeof c.devices, empty: string) =>
    list.length ? (
      <ul className={s.devices}>
        {list.map((d) => {
          const orders = c.orders.filter((o) => o.deviceTitle === d.title);
          return (
            <li key={d.id} className={s.device}>
              <b>
                {d.inventoryNo ? `${d.inventoryNo}: ` : ''}
                {d.title}
              </b>
              <span>
                {d.serial ? `S/N ${d.serial}` : 'серийный номер не указан'}
                {d.location ? `, ${d.location}` : ''}
                {orders.length ? `, обращений: ${orders.length}` : ''}
              </span>
              <span>
                <Button variant="ghost" size="sm" onClick={() => setJournalFor(d.id)}>
                  Паспорт и журнал
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
    ) : (
      <EmptyState icon={<FileText />} title={empty} />
    );

  const tabs: { value: Tab; label: string; count?: number }[] = [
    { value: 'orders', label: 'Заявки', count: c.orders.length },
    { value: 'devices', label: 'Техника', count: equipment.length },
    { value: 'cartridges', label: 'Картриджи', count: cartridges.length },
    { value: 'docs', label: 'Документы', count: c.documents.length + c.attachments.length },
    { value: 'tasks', label: 'Задачи', count: c.tasks.filter((t) => t.status === 'open').length },
  ];
  if (legal && (branches.data?.length || can('clients.fleet'))) tabs.splice(3, 0, { value: 'branches', label: 'Филиалы', count: branches.data?.length });
  if (legal && can('clients.edit')) tabs.splice(4, 0, { value: 'people', label: 'Сотрудники', count: people.data?.length });
  if (legal) tabs.push({ value: 'fleet', label: 'Парк техники', count: totals.pc + totals.mfu });
  tabs.push({ value: 'service', label: 'Выезд', count: c.devices.filter((d) => inspectionKindOf(d.deviceType)).length });

  return (
    <div>
      <BackLink fallback="/clients" fallbackLabel="Все клиенты" className={s.back} />

      <header className={s.head}>
        <span className={s.avatar}>{legal ? <Building2 aria-hidden /> : <UserRound aria-hidden />}</span>
        <div className={s.headMain}>
          <div className={s.tags}>
            <Pill tone={legal ? 'violet' : 'blue'}>{legal ? 'Юрлицо' : 'Физлицо'}</Pill>
            {active.length > 0 && <Pill tone="amber">в работе: {active.length}</Pill>}
            <Pill tone="outline">обращений всего: {c.orders.length}</Pill>
            {c.orders.length >= 5 && <Pill tone="teal">постоянный клиент</Pill>}
          </div>
          <h1 className={s.title}>{c.name}</h1>
          <ul className={s.contacts}>
            {c.phone && (
              <li>
                <a href={`tel:+${c.phone.replace(/\D/g, '')}`}>
                  <Phone aria-hidden />
                  {formatPhone(c.phone)}
                </a>
              </li>
            )}
            {c.phone2 && (
              <li>
                <a href={`tel:${c.phone2.replace(/[^\d+]/g, '')}`}>
                  <Phone aria-hidden />
                  {formatPhone(c.phone2)}
                </a>
              </li>
            )}
            {c.email && (
              <li>
                <a href={`mailto:${c.email}`}>
                  <Mail aria-hidden />
                  {c.email}
                </a>
              </li>
            )}
            {c.address && (
              <li>
                <MapPin aria-hidden />
                {c.address}
              </li>
            )}
            {c.contactPerson && (
              <li>
                <UserRound aria-hidden />
                {c.contactPerson}
              </li>
            )}
            {c.inn && (
              <li>
                ИНН {c.inn}
                {c.kpp && `, КПП ${c.kpp}`}
              </li>
            )}
          </ul>
          {c.note && <p className={s.note}>{c.note}</p>}
        </div>
        <div className={s.headActions}>
          {can('intake.create') && (
            <ButtonLink to={`/intake?client=${c.id}`} icon={<Plus size={18} aria-hidden />}>
              Принять технику
            </ButtonLink>
          )}
          {can('clients.edit') && (
            <Button variant="secondary" icon={<Pencil size={18} aria-hidden />} onClick={() => setEditing(true)}>
              Изменить
            </Button>
          )}
          {can('clients.edit') && (
            <Button variant="secondary" icon={<GitMerge size={18} aria-hidden />} onClick={() => setMerging(true)}>
              Перенести всё в другую организацию
            </Button>
          )}
          {can('clients.edit') && legal && (
            <Button variant="secondary" icon={<GitMerge size={18} aria-hidden />} onClick={() => setMakingBranch(true)}>
              Сделать филиалом
            </Button>
          )}
          {can('clients.edit') && (
            <Button variant="danger" icon={<Trash2 size={18} aria-hidden />} onClick={removeClient}>
              Удалить
            </Button>
          )}
        </div>
      </header>
      <MergeClientSheet open={merging} onClose={() => setMerging(false)} from={{ id: c.id, name: c.name }} />
      <MergeClientSheet open={makingBranch} onClose={() => setMakingBranch(false)} from={{ id: c.id, name: c.name }} asBranch />

      <div className={s.tabs}>
        <Tabs label="Разделы карточки" grid items={tabs} value={tab} onChange={setTab} />
      </div>

      {tab === 'orders' && (
        <Card>
          {c.orders.length > 1 && (
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
              <Input
                type="search"
                aria-label="Поиск по заявкам организации"
                placeholder="Поиск: номер, модель, серийный номер, неисправность"
                value={orderQuery}
                onChange={(e) => setOrderQuery(e.target.value)}
                style={{ flex: '1 1 260px' }}
              />
              <Select aria-label="Что показывать" value={orderKind} onChange={(e) => setOrderKind(e.target.value as 'all' | 'repair' | 'cartridge')} style={{ maxWidth: 220 }}>
                <option value="all">Всё</option>
                <option value="repair">Только ремонт (без картриджей)</option>
                <option value="cartridge">Только картриджи</option>
              </Select>
            </div>
          )}
          {branches.data?.length ? (
            <Select aria-label="Филиал" value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)}>
              <option value="">Все филиалы</option>
              <option value="0">Без филиала</option>
              {branches.data.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          ) : null}
          {c.orders.length ? (
            visibleOrders.length ? (
              visibleOrders.map((o) => <OrderRow key={o.id} order={o} />)
            ) : (
              <EmptyState icon={<FileText />} title="Ничего не найдено" />
            )
          ) : (
            <EmptyState icon={<FileText />} title="Заявок ещё не было" />
          )}
        </Card>
      )}

      {tab === 'branches' && legal && (
        <Card>
          <CardHead title="Филиалы" count={branches.data?.length}>
            {can('clients.fleet') && (
              <Button variant="secondary" size="sm" icon={<Plus size={16} aria-hidden />} onClick={() => setBranchForm({ open: true, branch: null })}>
                Добавить
              </Button>
            )}
          </CardHead>
          {branches.data?.length ? (
            <ul className={s.devices}>
              {branches.data.map((b) => (
                <li key={b.id} className={s.device}>
                  <b>{b.name}</b>
                  <span>{[b.address, b.contactPerson, b.phone && formatPhone(b.phone)].filter(Boolean).join(', ') || 'Данные не указаны'}</span>
                  <span className="row wrap" style={{ gap: 4 }}>
                    <ButtonLink to={`/orders?view=list&branch=${b.id}`} variant="ghost" size="sm">
                      Заявки: {b.ordersCount}
                    </ButtonLink>
                    <ButtonLink to={`/intake?client=${c.id}&branch=${b.id}`} variant="secondary" size="sm">
                      Принять технику
                    </ButtonLink>
                    <Button variant="secondary" size="sm" onClick={() => setBranchTask(b)}>
                      Поставить задачу
                    </Button>
                    {can('clients.fleet') && (
                      <>
                        <Button variant="ghost" size="sm" onClick={() => setBranchForm({ open: true, branch: b })}>
                          Изменить
                        </Button>
                        <IconButton label="Удалить филиал" onClick={() => removeBranch(b)}>
                          <Trash2 />
                        </IconButton>
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={<Building2 />} title="Филиалов нет">
              Добавьте филиал, и при приёме техники от этой организации его можно будет выбрать.
            </EmptyState>
          )}
        </Card>
      )}

      {tab === 'people' && canPeople && (
        <Card>
          <CardHead title="Сотрудники организации" count={people.data?.length}>
            <Button
              variant="secondary"
              size="sm"
              icon={<Plus size={16} aria-hidden />}
              onClick={() => setContactForm({ open: true, contact: null })}
            >
              Добавить
            </Button>
          </CardHead>
          {people.data?.length ? (
            <ul className={s.devices}>
              {people.data.map((p) => (
                <li key={p.id} className={s.device}>
                  <b>{p.fullName}</b>
                  <span>{contactLine(p) || 'Телефон не указан'}</span>
                  <span className="row wrap" style={{ gap: 4 }}>
                    <Button variant="ghost" size="sm" onClick={() => setContactForm({ open: true, contact: p })}>
                      Изменить
                    </Button>
                    {p.personClientId ? (
                      <ButtonLink to={`/clients/${p.personClientId}`} variant="ghost" size="sm">
                        Личная карточка
                      </ButtonLink>
                    ) : (
                      <Button variant="ghost" size="sm" onClick={() => asPerson(p)}>
                        Завести как частного клиента
                      </Button>
                    )}
                    <IconButton label="Удалить сотрудника" onClick={() => removeContact(p)}>
                      <Trash2 />
                    </IconButton>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={<Users />} title="Сотрудников пока нет">
              Люди из организации появляются здесь, когда вы выбираете их или добавляете при приёме техники.
            </EmptyState>
          )}
        </Card>
      )}

      {tab === 'devices' && (
        <Card>
          <CardHead title="Техника" count={equipment.length} />
          {deviceList(equipment, 'Техники нет')}
        </Card>
      )}

      {tab === 'cartridges' && (
        <Card>
          <CardHead title="Картриджи" count={cartridges.length}>
            <Button variant="secondary" size="sm" onClick={() => setRefillOpen(true)}>
              Заправка картриджей
            </Button>
          </CardHead>
          {deviceList(cartridges, 'Картриджей нет')}
        </Card>
      )}

      {tab === 'docs' && (
        <div className={s.docsGrid}>
          <Card>
            <CardHead title="Квитанции и акты" count={c.documents.length} />
            {c.documents.length ? (
              <ul className={s.docs}>
                {c.documents.map((d) => (
                  <li key={`${d.kind}${d.id}`} className={s.doc}>
                    {d.kind === 'act' ? <FileText aria-hidden /> : <Printer aria-hidden />}
                    {d.kind === 'act' ? (
                      <Link to={`/acts/${d.id}`} className={s.docMain}>
                        <b>Акт №{d.number}</b>
                        <span>
                          заявка №{d.orderNumber}, {fmtWhen(d.createdAt)}
                        </span>
                      </Link>
                    ) : (
                      <span className={s.docMain}>
                        <b>Квитанция о приёме</b>
                        <span>
                          №{d.orderNumber}, {fmtWhen(d.createdAt)}
                        </span>
                      </span>
                    )}
                    <DocLink href={d.url} name={d.kind === 'act' ? `Акт ${d.number}.pdf` : `Квитанция ${d.orderNumber}.pdf`} className={s.pdf}>
                      PDF
                    </DocLink>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Документов пока нет.</p>
            )}
          </Card>
          <Card>
            <CardHead title="Файлы" count={c.attachments.length}>
              <UploadButton target={{ clientId: c.id }} onUploaded={() => inv('client')} label="Добавить" />
            </CardHead>
            {c.attachments.length ? <AttachmentList items={c.attachments} onDeleted={() => inv('client')} /> : <AttachHint />}
          </Card>
        </div>
      )}

      {tab === 'tasks' && (
        <Card>
          {c.tasks.length ? (
            c.tasks.map((t) => <TaskRow key={t.id} task={t} onOpen={() => setTaskId(t.id)} showAssignee />)
          ) : (
            <EmptyState icon={<FileText />} title="Задач нет" />
          )}
        </Card>
      )}

      {tab === 'fleet' && legal && (
        <Card>
          <CardHead title="Чек-лист парка техники">
            {can('clients.fleet') && (
              <Button size="sm" icon={<Save size={16} aria-hidden />} loading={savingFleet} onClick={saveFleet}>
                Сохранить
              </Button>
            )}
          </CardHead>
          <FleetEditor rows={fleet} onChange={setFleet} />
        </Card>
      )}

      {tab === 'service' && (
        <Card>
          <CardHead title="Выезд к клиенту">
            <div className="row wrap">
              {can('clients.fleet') && (
                <Button size="sm" variant="secondary" icon={<Plus size={16} aria-hidden />} onClick={() => setAddDevice(true)}>
                  Добавить технику
                </Button>
              )}
              {can('tasks.create') && (
                <Button size="sm" icon={<CalendarCheck size={16} aria-hidden />} onClick={() => setVisit(true)}>
                  Назначить выезд
                </Button>
              )}
            </div>
          </CardHead>
          <p className="muted" style={{ margin: 0 }}>
            В задаче выезда специалист видит технику клиента по отделам: компьютеры и принтеры. Нажимает на устройство, проходит
            его бланк и оставляет комментарии к пунктам. Устройство с галочками загорается зелёным, с замечанием жёлтым или красным.
            Пункты бланков правятся в «Настройки → Справочники → Проверка ПК / Проверка МФУ».
          </p>
        </Card>
      )}
      {tab === 'service' && (
        <div style={{ marginTop: 'var(--s-4)' }}>
          <InspectionsCard clientId={c.id} devices={c.devices} />
        </div>
      )}
      {tab === 'service' && (
        <div style={{ marginTop: 'var(--s-4)' }}>
          <ServicePlanCard clientId={c.id} />
        </div>
      )}

      <TaskFormSheet
        open={visit}
        onClose={() => setVisit(false)}
        clientId={c.id}
        presetTitle={`Выезд: ${c.name}`}
        visit
      />
      <DeviceAddSheet
        clientId={c.id}
        open={addDevice}
        onClose={() => setAddDevice(false)}
        locations={[...new Set(c.devices.map((d) => d.location?.trim()).filter((x): x is string => Boolean(x)))]}
      />
      <ClientFormSheet open={editing} onClose={() => setEditing(false)} client={c} />
      <DeviceJournalSheet device={c.devices.find((d) => d.id === journalFor) ?? null} onClose={() => setJournalFor(null)} />
      <RefillSheet clientId={c.id} open={refillOpen} onClose={() => setRefillOpen(false)} />
      <TaskFormSheet
        open={Boolean(branchTask)}
        onClose={() => setBranchTask(null)}
        clientId={c.id}
        branchId={branchTask?.id}
        presetTitle={branchTask ? `${c.name}, ${branchTask.name}: ` : undefined}
      />
      <BranchFormSheet open={branchForm.open} clientId={c.id} branch={branchForm.branch} onClose={() => setBranchForm({ open: false, branch: null })} />
      <ContactFormSheet
        open={contactForm.open}
        clientId={c.id}
        contact={contactForm.contact}
        onClose={() => setContactForm({ open: false, contact: null })}
        onSaved={() => setContactForm({ open: false, contact: null })}
      />
      <TaskSheet taskId={taskId} onClose={() => setTaskId(null)} />
    </div>
  );
}
