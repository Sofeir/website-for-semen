import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ClipboardList, Inbox, PackageCheck, Plus } from 'lucide-react';
import { useAuth, useMe } from '@/app/auth';
import { useCloseTasks, useDashboard, useSettings } from '@/api/queries';
import { fmtDay, fmtWeekday } from '@/lib/dates';
import { useDocumentTitle } from '@/lib/hooks';
import { OrderRow } from '@/components/OrderRow';
import { TaskRow } from '@/components/TaskRow';
import { TaskSheet } from '@/components/TaskSheet';
import { TaskFormSheet } from '@/components/TaskFormSheet';
import { Button, ButtonLink, cx } from '@/ui/Button';
import { Card, CardHead, EmptyState, ErrorBox, PageHeader, Plate, Skeleton } from '@/ui/Display';
import { useToast } from '@/ui/Toast';
import { ApiError } from '@/api/http';
import { staffFirstName } from '@/lib/names';
import s from './DashboardPage.module.css';

export default function DashboardPage() {
  useDocumentTitle('Сегодня');
  const me = useMe();
  const { can } = useAuth();
  // у сотрудника «только задачи» нет заявок — на главной только его задачи
  const workspace = can('workspace.view');
  const q = useDashboard();
  const settings = useSettings();
  const closeTasks = useCloseTasks();
  const toast = useToast();
  const [openTask, setOpenTask] = useState<number | null>(null);
  const [newTask, setNewTask] = useState(false);
  const now = new Date();
  const d = q.data;

  const quickClose = async (id: number) => {
    try {
      await closeTasks.mutateAsync({ ids: [id], comment: null });
      toast.success('Задача закрыта');
    } catch (e) {
      const err = e as ApiError;
      // Нужно решение клиента, выдача или подтверждение директора: такая задача закрывается в своём окне, открываем его
      if (err.data?.need || err.status === 403) {
        toast.error('Эту задачу закрывают в её окне', err.message);
        setOpenTask(id);
        return;
      }
      toast.error('Не получилось закрыть', err.message);
    }
  };

  const stats = d
    ? [
        { label: 'Мои задачи на сегодня', value: d.counts.today, to: '/tasks' },
        {
          label: d.overdueScope === 'all' ? 'Просрочено у всех' : 'Просрочено у меня',
          value: d.counts.overdue,
          to: '/tasks?overdue=1',
          alert: d.counts.overdue > 0,
        },
        ...(workspace
          ? [
              { label: 'Техника в работе', value: d.counts.inWork, to: '/orders' },
              { label: 'Готово к выдаче', value: d.counts.ready, to: '/orders?view=list&stage=ready', ok: true },
            ]
          : []),
      ]
    : [];

  return (
    <>
      <PageHeader
        title={`Сегодня, ${fmtDay(now)}`}
        subtitle={`${capitalize(fmtWeekday(now))}. Рабочий день до ${settings.data?.work.workEnd ?? '20:00'}.`}
        actions={
          <Button variant="secondary" size="sm" icon={<Plus size={18} aria-hidden />} onClick={() => setNewTask(true)}>
            Поставить задачу
          </Button>
        }
      />

      {q.isError && <ErrorBox error={q.error} />}

      <Plate className={s.plate}>
        <p className={s.greeting}>
          {greeting(now)}, {staffFirstName(me.fullName)}
        </p>
        <div className={cx(s.stats, !workspace && s.statsTwo)}>
          {(d ? stats : Array.from({ length: workspace ? 4 : 2 }, () => null)).map((st, i) =>
            st ? (
              <Link key={st.label} to={st.to} className={s.stat}>
                <span className={`${s.statValue} ${st.alert ? s.statAlert : ''} ${st.ok && st.value ? s.statOk : ''}`}>
                  {st.value}
                </span>
                <span className={s.statLabel}>{st.label}</span>
              </Link>
            ) : (
              <div key={i} className={s.stat}>
                <Skeleton h={40} w={60} />
              </div>
            ),
          )}
        </div>
      </Plate>

      <div className={s.grid}>
        <div className={s.col}>
          <Card>
            <CardHead title="Мои задачи на сегодня" count={d?.myTasksToday.length}>
              <Link to="/tasks" className={s.more}>
                Все задачи
              </Link>
            </CardHead>
            {!d ? (
              <ListSkeleton />
            ) : d.myTasksToday.length ? (
              <div className={s.list}>
                {d.myTasksToday.map((t) => (
                  <TaskRow
                    key={t.id}
                    task={t}
                    onOpen={() => setOpenTask(t.id)}
                    onToggle={() => quickClose(t.id)}
                    checkLabel={`Закрыть задачу: ${t.title}`}
                  />
                ))}
              </div>
            ) : (
              <EmptyState icon={<CheckCircle2 />} title="На сегодня всё">
                Новые задачи появятся здесь и в колокольчике.
              </EmptyState>
            )}
          </Card>
          {d && d.myTasksLater.length > 0 && (
            <Card>
              <CardHead title="Дальше по срокам" count={d.myTasksLater.length} />
              <div className={s.list}>
                {d.myTasksLater.map((t) => (
                  <TaskRow
                    key={t.id}
                    task={t}
                    onOpen={() => setOpenTask(t.id)}
                    onToggle={() => quickClose(t.id)}
                    checkLabel={`Закрыть задачу: ${t.title}`}
                  />
                ))}
              </div>
            </Card>
          )}
          {workspace && (
            <Card>
              <CardHead title="Готово к выдаче" count={d?.readyOrders.length} />
              {!d ? (
                <ListSkeleton />
              ) : d.readyOrders.length ? (
                <div className={s.list}>
                  {d.readyOrders.map((o) => (
                    <OrderRow key={o.id} order={o} showStage={false} />
                  ))}
                </div>
              ) : (
                <EmptyState icon={<PackageCheck />} title="Пока нечего выдавать">
                  Когда мастер переведёт заявку в «Готово», она появится здесь.
                </EmptyState>
              )}
            </Card>
          )}
          {workspace && (
            <Card>
              <CardHead title="Картриджи">
                <Link to="/cartridges" className={s.more}>
                  Все картриджи
                </Link>
              </CardHead>
              {!d ? (
                <ListSkeleton />
              ) : (
                <div className={s.cartridges}>
                  {[
                    { label: 'Новые', hint: 'за 2 дня', value: d.cartridges.fresh, to: '/cartridges?status=new' },
                    { label: 'В работе', value: d.cartridges.inWork, to: '/cartridges' },
                    { label: 'Готово к выдаче', value: d.cartridges.ready, to: '/cartridges?status=ready', ok: true },
                  ].map((c) => (
                    <Link key={c.label} to={c.to} className={s.cartridge}>
                      <span className={cx(s.cartridgeValue, c.ok && c.value > 0 && s.cartridgeOk)}>{c.value}</span>
                      <span className={s.cartridgeLabel}>
                        {c.label}
                        {c.hint && <small> {c.hint}</small>}
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </Card>
          )}
        </div>
        <div className={s.col}>
          <Card>
            <CardHead title={d?.overdueScope === 'all' ? 'Просрочено у всех' : 'Просрочено'} count={d?.overdue.length} />
            {!d ? (
              <ListSkeleton />
            ) : d.overdue.length ? (
              <div className={s.list}>
                {d.overdue.map((t) => (
                  <TaskRow key={t.id} task={t} onOpen={() => setOpenTask(t.id)} showAssignee={d.overdueScope === 'all'} />
                ))}
              </div>
            ) : (
              <EmptyState icon={<CheckCircle2 />} title="Просрочек нет">
                Все задачи укладываются в сроки.
              </EmptyState>
            )}
          </Card>
          {workspace && (
            <Card>
              <CardHead title="Новые заявки" count={d?.newOrders.length}>
                <Link to="/orders" className={s.more}>
                  Все заявки
                </Link>
              </CardHead>
              {!d ? (
                <ListSkeleton />
              ) : d.newOrders.length ? (
                <div className={s.list}>
                  {d.newOrders.map((o) => (
                    <OrderRow key={o.id} order={o} />
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={<Inbox />}
                  title="За два дня новых заявок нет"
                  action={
                    can('intake.create') ? (
                      <ButtonLink to="/intake" icon={<ClipboardList size={18} aria-hidden />}>
                        Принять технику
                      </ButtonLink>
                    ) : undefined
                  }
                />
              )}
            </Card>
          )}
        </div>
      </div>

      <TaskSheet taskId={openTask} onClose={() => setOpenTask(null)} />
      <TaskFormSheet open={newTask} onClose={() => setNewTask(false)} />
    </>
  );
}

function ListSkeleton() {
  return (
    <div className="stack" style={{ gap: 12 }}>
      <Skeleton h={44} />
      <Skeleton h={44} />
      <Skeleton h={44} />
    </div>
  );
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function greeting(d: Date) {
  const h = d.getHours();
  if (h < 5) return 'Доброй ночи';
  if (h < 12) return 'Доброе утро';
  if (h < 18) return 'Добрый день';
  return 'Добрый вечер';
}
