import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  ArrowLeft,
  ArrowRightLeft,
  Eye,
  EyeOff,
  FilePlus2,
  FileText,
  ListPlus,
  Pencil,
  Phone,
  Printer,
  RotateCcw,
  Undo2,
  Wrench,
} from 'lucide-react';
import { REFILL_OP_LABELS, WORK_KIND_LABELS, formatMoney, formatPhone, type RefillOp } from '@sd/shared';
import { api, ApiError } from '@/api/http';
import { useAuth, useMe } from '@/app/auth';
import { useDictionaries, useInvalidate, useOrder } from '@/api/queries';
import { fmtWhen } from '@/lib/dates';
import { useDocumentTitle } from '@/lib/hooks';
import { BackLink } from '@/components/BackLink';
import { OrderHistory } from './OrderHistory';
import { AdvanceSheet, ReassignSheet, ReopenSheet, StepBackSheet } from '@/components/AdvanceSheet';
import { AttachHint, AttachmentList, UploadButton } from '@/components/Attachments';
import { DeviceJournalSheet } from '@/components/DeviceJournalSheet';
import { OrderEditSheet } from '@/components/OrderEditSheet';
import { StageRail } from '@/components/StageRail';
import { WorkSheet } from '@/components/WorkSheet';
import { TaskRow } from '@/components/TaskRow';
import { TaskSheet } from '@/components/TaskSheet';
import { TaskFormSheet } from '@/components/TaskFormSheet';
import { Button, ButtonLink, IconButton, cx } from '@/ui/Button';
import { Card, CardHead, DescList, EmptyState, ErrorBox, NumberTag, Pill, Plate, Spinner, StagePill } from '@/ui/Display';
import { Field, Input, Textarea, formStyles } from '@/ui/Form';
import { Sheet } from '@/ui/Sheet';
import { CARTRIDGE_TYPE } from '@/lib/stages';
import { useToast } from '@/ui/Toast';
import s from './OrderPage.module.css';
import { DocLink } from '@/components/FileViewer';

export default function OrderPage() {
  const id = Number(useParams().id);
  const q = useOrder(id);
  const dict = useDictionaries();
  const me = useMe();
  const { can } = useAuth();
  const inv = useInvalidate();
  const [advanceOpen, setAdvanceOpen] = useState(false);
  const [reassignOpen, setReassignOpen] = useState(false);
  const [reassignFix, setReassignFix] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [backOpen, setBackOpen] = useState(false);
  const [journalOpen, setJournalOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [workOpen, setWorkOpen] = useState(false);
  const [agreedOpen, setAgreedOpen] = useState(false);
  const [taskId, setTaskId] = useState<number | null>(null);
  const [newTask, setNewTask] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const o = q.data;
  useDocumentTitle(o ? `№${o.number}` : 'Заявка');

  // Не хватает записи работы или согласованных срока и суммы: окно закрытия этапа отправило сюда. Прокручиваем к нужному месту и подсвечиваем его.
  const [params, setParams] = useSearchParams();
  const focusParam = params.get('focus');
  const [flash, setFlash] = useState<'works' | 'agreed' | null>(null);
  useEffect(() => {
    if (!o || (focusParam !== 'works' && focusParam !== 'agreed' && focusParam !== 'counter')) return;
    if (focusParam === 'counter') {
      const next = new URLSearchParams(params);
      next.delete('focus');
      setParams(next, { replace: true });
      setJournalOpen(true);
      return;
    }
    const next = new URLSearchParams(params);
    next.delete('focus');
    setParams(next, { replace: true });
    setFlash(focusParam);
    // Сразу открываем окно, где это заполняется: человек пришёл заполнить, а не искать кнопку
    if (focusParam === 'works') setWorkOpen(true);
    else if (can('orders.assign') || o.responsibleId === me.id) setAgreedOpen(true);
    // Таймеры не отменяем при смене адреса: сам параметр мы только что убрали из адреса, а прокрутка и подсветка должны дойти до конца
    setTimeout(() => document.getElementById(`focus-${focusParam}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
    setTimeout(() => setFlash(null), 7000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusParam, o?.id]);

  if (q.isLoading || !dict.data) return <Spinner />;
  if (q.isError || !o) return <ErrorBox error={q.error} />;

  const stages = dict.data.stages.filter((st) => st.isActive);
  const isIssued = Boolean(o.issuedAt);
  const canReassign = !isIssued && (can('orders.assign') || o.responsibleId === me.id);
  // Передал не тому: передавший заменяет адресата, пока заявка у того; это видно всем, кто передавал
  const canFixHandover = !isIssued && o.handedOverByMe;
  // Картриджам акт не нужен: предупреждения «акта нет» при выдаче им не показываем
  const target = { ...o, hasAct: o.acts.length > 0 || o.device.deviceType === CARTRIDGE_TYPE };
  // Срок этапа живёт в задаче этапа: правят его там (сотрудник — пока не просрочено, директор — всегда)
  const stageTask = o.tasks.find((t) => t.isStageTask && t.status === 'open');
  // Править заявку и согласованное может любой, кто её видит: все правки пишутся в историю изменений
  const canEditAgreed = true;
  // Деньги по заявке: пока работы записаны без суммы или закупки, показываем то, что вписали при согласовании
  const worksSum = o.works.some((w) => w.amount !== null) ? o.works.reduce((acc, w) => acc + (w.amount ?? 0), 0) : null;
  const worksPurchase = o.works.some((w) => w.purchasePrice !== null) ? o.works.reduce((acc, w) => acc + (w.purchasePrice ?? 0), 0) : null;
  const moneySum = worksSum ?? o.agreedSum;
  const moneyPurchase = worksPurchase ?? o.agreedPurchase;
  const money = moneySum !== null || moneyPurchase !== null ? { sum: moneySum, purchase: moneyPurchase, fromWorks: worksSum !== null } : null;
  // После согласования договорённость видна сразу под результатом диагностики, а не внизу страницы
  const hasAgreed = !!(o.agreedTerm || o.agreedSum !== null || o.agreedPurchase !== null || o.agreedNote);
  const agreedOnTop = hasAgreed && o.stageCode !== 'approval';
  // Результат диагностики: то, что написал мастер, передавая заявку дальше с этапа «Диагностика». Хранится в записи следующего этапа.
  const diagIndex = o.history.reduce((acc, h, i) => (h.kind === 'stage' && h.stageCode === 'diagnostics' ? i : acc), -1);
  const diagResult =
    diagIndex >= 0 ? o.history.slice(diagIndex + 1).find((h) => h.kind === 'stage' && h.stageCode !== 'diagnostics' && h.comment?.trim()) : undefined;

  return (
    <div className={s.page}>
      <BackLink fallback="/orders" fallbackLabel="Все заявки" className={s.back} />

      <header className={s.head}>
        <div className={s.headMain}>
          <div className={s.headTags}>
            <NumberTag>{o.number}</NumberTag>
            <StagePill name={o.stageName} color={o.stageColor} />
            {o.overdue && (
              <Pill tone="red" dot>
                Срок этапа прошёл
              </Pill>
            )}
            {o.clientKind === 'legal' && <Pill tone="outline">юрлицо</Pill>}
            {o.outcome === 'declined' && <Pill tone="outline">без ремонта</Pill>}
            {o.reopenCount > 0 && <Pill tone="outline">повторно: {o.reopenCount}</Pill>}
          </div>
          <h1 className={s.title}>{o.deviceTitle}</h1>
          <p className={s.sub}>
            <Link to={`/clients/${o.clientId}`}>{o.clientName}</Link>
            {o.clientPhone && (
              <>
                {', '}
                <a href={`tel:+${o.clientPhone.replace(/\D/g, '')}`} className={s.tel}>
                  <Phone size={14} aria-hidden />
                  {formatPhone(o.clientPhone)}
                </a>
              </>
            )}
          </p>
        </div>
      </header>

      <Card className={s.railCard}>
        <StageRail stages={stages} currentId={o.stageId} />
      </Card>

      <div className={s.actions}>
        {o.canAdvance && o.nextStage && (
          <Button
            icon={<ArrowRight size={18} aria-hidden />}
            onClick={() => setAdvanceOpen(true)}
          >
            {`Дальше: ${o.nextStage.name}`}
          </Button>
        )}
        {o.stageCode === 'approval' && canEditAgreed && (
          <Button variant="secondary" icon={<Pencil size={18} aria-hidden />} onClick={() => setAgreedOpen(true)}>
            Записать разговор с клиентом
          </Button>
        )}
        {canFixHandover && (
          <Button
            variant="secondary"
            icon={<Undo2 size={18} aria-hidden />}
            onClick={() => {
              setReassignFix(true);
              setReassignOpen(true);
            }}
          >
            Передал не тому
          </Button>
        )}
        {canReassign && (
          <Button
            variant="secondary"
            icon={<ArrowRightLeft size={18} aria-hidden />}
            onClick={() => {
              setReassignFix(false);
              setReassignOpen(true);
            }}
          >
            Передать
          </Button>
        )}
        {o.prevStage && (
          <Button variant="secondary" icon={<ArrowLeft size={18} aria-hidden />} onClick={() => setBackOpen(true)}>
            На этап назад
          </Button>
        )}
        {o.canReopen && (
          <Button variant="secondary" icon={<RotateCcw size={18} aria-hidden />} onClick={() => setReopenOpen(true)}>
            Открыть заново
          </Button>
        )}
        {/* Акт уже есть: кнопка открывает его (там же PDF). Акта нет: кнопка составляет новый. */}
        {o.acts.map((a) => (
          <ButtonLink key={a.id} to={`/acts/${a.id}`} variant="secondary" icon={<FileText size={18} aria-hidden />}>
            Акт №{a.number}
          </ButtonLink>
        ))}
        {!o.acts.length && can('acts.edit') && (
          <ButtonLink to={`/acts/new?order=${o.id}`} variant="secondary" icon={<FilePlus2 size={18} aria-hidden />}>
            Составить акт
          </ButtonLink>
        )}
        {o.receiptUrl && (
          <DocLink className={s.linkBtn} href={o.receiptUrl} name={`Квитанция ${o.number}.pdf`}>
            <Printer size={18} aria-hidden />
            Квитанция
          </DocLink>
        )}
      </div>

      {diagResult && (
        <Card className={s.diagCard}>
          <CardHead title="Результат диагностики" />
          <p className={s.diagText}>{diagResult.comment}</p>
          <p className={s.diagMeta}>
            {diagResult.fromUserName ? `${diagResult.fromUserName}, ` : ''}
            {fmtWhen(diagResult.startedAt)}
          </p>
        </Card>
      )}

      {agreedOnTop && (
        <Card id="focus-agreed" className={s.agreedCard}>
          <CardHead title="Согласовано с клиентом">
            {canEditAgreed && (
              <Button variant="ghost" size="sm" icon={<Pencil size={16} aria-hidden />} onClick={() => setAgreedOpen(true)}>
                Изменить
              </Button>
            )}
          </CardHead>
          <DescList
            items={[
              ['Срок', o.agreedTerm],
              ['Сумма', o.agreedSum !== null && formatMoney(o.agreedSum)],
              ['Закупка', o.agreedPurchase !== null && formatMoney(o.agreedPurchase)],
              ['Разговор с клиентом', o.agreedNote && <span style={{ whiteSpace: 'pre-wrap' }}>{o.agreedNote}</span>],
            ]}
          />
        </Card>
      )}

      <div className={s.grid}>
        <div className={s.col}>
          <Card>
            <CardHead title="Техника">
              <Button variant="ghost" size="sm" icon={<Pencil size={16} aria-hidden />} onClick={() => setEditOpen(true)}>
                Править заявку
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setJournalOpen(true)}>
                Паспорт и журнал
              </Button>
            </CardHead>
            <DescList
              items={[
                [
                  'Акт работ',
                  o.acts.length > 0 && (
                    <span className={s.chips}>
                      {o.acts.map((a) => (
                        <span key={a.id} className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                          <Link to={`/acts/${a.id}`} style={{ whiteSpace: 'nowrap' }}>
                            Акт №{a.number}
                          </Link>
                          <DocLink href={`/api/documents/act/${a.id}.pdf`} name={`Акт ${a.number}.pdf`} className={s.pdf}>
                            PDF
                          </DocLink>
                        </span>
                      ))}
                    </span>
                  ),
                ],
                ['Номер', o.device.inventoryNo],
                ['Где стоит', o.device.location],
                ['Тип', o.device.deviceType],
                ['Марка и модель', [o.device.brand, o.device.model].filter(Boolean).join(' ') || '—'],
                ['Серийный номер', o.device.serial || 'не указан'],
                ['Филиал', o.branchName ?? o.branch],
                [
                  'Заявку подал',
                  o.contact ? (
                    <span>
                      {o.contact.fullName}
                      {o.contact.position && `, ${o.contact.position}`}
                      {o.contact.phone && (
                        <>
                          {', '}
                          <a href={`tel:+${o.contact.phone.replace(/\D/g, '')}`} className={s.tel}>
                            <Phone size={14} aria-hidden />
                            {formatPhone(o.contact.phone)}
                          </a>
                        </>
                      )}
                    </span>
                  ) : (
                    o.requesterName
                  ),
                ],
                [
                  'Пользователь',
                  o.device.userName && (
                    <span>
                      {o.device.userName}
                      {o.device.userPosition && `, ${o.device.userPosition}`}
                      {o.device.userPhone && (
                        <>
                          {', '}
                          <a href={`tel:+${o.device.userPhone.replace(/\D/g, '')}`} className={s.tel}>
                            <Phone size={14} aria-hidden />
                            {formatPhone(o.device.userPhone)}
                          </a>
                        </>
                      )}
                    </span>
                  ),
                ],
                ['Отдел', o.department],
                ['Неисправность', o.fault],
                [
                  'Внешний вид',
                  (o.appearance.length || o.appearanceNote) && (
                    <span className={s.chips}>
                      {o.appearance.map((a) => (
                        <Pill key={a}>{a}</Pill>
                      ))}
                      {o.appearanceNote && <span className={s.note}>{o.appearanceNote}</span>}
                    </span>
                  ),
                ],
                [
                  'Комплектность',
                  (o.kit.length || o.kitNote) && (
                    <span className={s.chips}>
                      {o.kit.map((a) => (
                        <Pill key={a}>{a}</Pill>
                      ))}
                      {o.kitNote && <span className={s.note}>{o.kitNote}</span>}
                    </span>
                  ),
                ],
                [
                  'Пароль устройства',
                  o.devicePassword ? (
                    <span className="row" style={{ gap: 4 }}>
                      <code className={s.password}>{showPassword ? o.devicePassword : '••••••'}</code>
                      <IconButton
                        label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                        onClick={() => setShowPassword(!showPassword)}
                      >
                        {showPassword ? <EyeOff /> : <Eye />}
                      </IconButton>
                    </span>
                  ) : (
                    'не сообщали'
                  ),
                ],
                ['Примерная стоимость', o.estimatedCost !== null && formatMoney(o.estimatedCost)],
                ['Комментарий', o.comment],
                ['Принял', o.acceptedByName && `${o.acceptedByName}, ${fmtWhen(o.createdAt)}`],
                ...(o.deviceType === 'Принтеры/МФУ'
                  ? [
                      [
                        'Пробег при приёме',
                        o.intakeCounter === null ? 'не записан (запишите в «Паспорт и журнал»)' : o.intakeCounter === 0 ? '0 (счётчика нет)' : `${o.intakeCounter.toLocaleString('ru-RU')} стр.`,
                      ] as [string, string],
                    ]
                  : []),
                ['Техника возвращена', o.deviceReturnedAt && fmtWhen(o.deviceReturnedAt)],
              ]}
            />
          </Card>

          {!agreedOnTop && (
          <Card id="focus-agreed" className={cx(flash === 'agreed' && s.flash)}>
            <CardHead title="Согласовано с клиентом">
              {canEditAgreed && (
                <Button variant="ghost" size="sm" icon={<Pencil size={16} aria-hidden />} onClick={() => setAgreedOpen(true)}>
                  Изменить
                </Button>
              )}
            </CardHead>
            {flash === 'agreed' && <p className={s.flashHint}>Впишите срок и сумму, которые согласовали с клиентом: без них согласование не закрыть.</p>}
            {o.agreedTerm || o.agreedSum !== null || o.agreedPurchase !== null || o.agreedNote ? (
              <DescList
                items={[
                  ['Срок', o.agreedTerm],
                  ['Сумма', o.agreedSum !== null && formatMoney(o.agreedSum)],
                  ['Закупка', o.agreedPurchase !== null && formatMoney(o.agreedPurchase)],
                  ['Разговор с клиентом', o.agreedNote && <span style={{ whiteSpace: 'pre-wrap' }}>{o.agreedNote}</span>],
                ]}
              />
            ) : (
              <p className="muted">Пока пусто. Запишите, что сказали клиенту (сумма, варианты), о чём договорились и чего ждёте.</p>
            )}
          </Card>
          )}

          <Card id="focus-works" className={cx(flash === 'works' && s.flash)}>
            <CardHead title="Работы по заявке" count={o.works.length}>
              <Button variant="ghost" size="sm" icon={<Wrench size={16} aria-hidden />} onClick={() => setWorkOpen(true)}>
                Записать
              </Button>
            </CardHead>
            {flash === 'works' && <p className={s.flashHint}>Запишите, какая работа сделана: без записи ремонт закрыть нельзя.</p>}
            {money && (
              <DescList
                items={[
                  ['Сумма', money.sum !== null && `${formatMoney(money.sum)} (${money.fromWorks ? 'по записанным работам' : 'согласованная с клиентом'})`],
                  ['Закупка', money.purchase !== null && formatMoney(money.purchase)],
                  ['Разница', money.sum !== null && money.purchase !== null && formatMoney(Math.round((money.sum - money.purchase) * 100) / 100)],
                ]}
              />
            )}
            {o.works.length ? (
              <ul className={s.docs}>
                {o.works.map((w) => {
                  const part = [w.partBrand, w.partSpec].filter(Boolean).join(' ');
                  return (
                    <li key={w.id} className={s.doc}>
                      <Wrench aria-hidden className={s.docIcon} />
                      <div className={s.docMain}>
                        <b>
                          {w.title}
                          {w.qty > 1 ? ` × ${w.qty}` : ''}
                          {w.amount !== null ? `, ${formatMoney(w.amount)}` : ''}
                        </b>
                        <span>
                          {WORK_KIND_LABELS[w.kind]}, {fmtWhen(w.doneAt)}
                          {w.performerName && `, делал ${w.performerName}`}
                          {part && `, ${part}`}
                          {w.purchasePrice !== null ? `, закупка ${formatMoney(w.purchasePrice)}` : ''}
                          {w.warrantyMonths ? `, гарантия ${w.warrantyMonths} мес.` : ''}
                          {w.ops.length > 0 && `, ${w.ops.map((x) => REFILL_OP_LABELS[x as RefillOp] ?? x).join(', ')}`}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="muted">Пока никто не записал, что сделано. Здесь видно, кто что менял и сколько это стоило.</p>
            )}
          </Card>

          <Card>
            <CardHead title="Этапы и задачи заявки" count={o.tasks.length}>
              <Button variant="ghost" size="sm" icon={<ListPlus size={18} aria-hidden />} onClick={() => setNewTask(true)}>
                Задача
              </Button>
            </CardHead>
            {o.tasks.length ? (
              <div>
                {o.tasks.map((t) => (
                  <TaskRow key={t.id} task={t} onOpen={() => setTaskId(t.id)} showAssignee />
                ))}
              </div>
            ) : (
              <p className="muted">Задач нет.</p>
            )}
          </Card>

          <Card>
            <CardHead title="Акты выполненных работ" count={o.acts.length}>
              {o.acts.length > 0 && can('acts.edit') && (
                <ButtonLink to={`/acts/new?order=${o.id}`} variant="ghost" size="sm" icon={<FilePlus2 size={18} aria-hidden />}>
                  Ещё акт
                </ButtonLink>
              )}
            </CardHead>
            {o.acts.length ? (
              <ul className={s.docs}>
                {o.acts.map((a) => (
                  <li key={a.id} className={s.doc}>
                    <FileText aria-hidden className={s.docIcon} />
                    <Link to={`/acts/${a.id}`} className={s.docMain}>
                      <b>Акт №{a.number}</b>
                      <span>
                        {formatMoney(a.total)}, изменён {fmtWhen(a.updatedAt)}
                      </span>
                    </Link>
                    <DocLink href={`/api/documents/act/${a.id}.pdf`} name={`Акт ${a.number}.pdf`} className={s.pdf}>
                      PDF
                    </DocLink>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState
                icon={<FileText />}
                title="Акта пока нет"
                action={
                  can('acts.edit') ? (
                    <ButtonLink to={`/acts/new?order=${o.id}`} size="sm" icon={<FilePlus2 size={18} aria-hidden />}>
                      Оформить акт
                    </ButtonLink>
                  ) : undefined
                }
              >
                В одном акте может быть несколько работ из прайса и свои строки.
              </EmptyState>
            )}
          </Card>
        </div>

        <div className={s.col}>
          <Plate className={s.now}>
            <p className={s.nowLabel}>{isIssued ? 'Выдано клиенту' : 'Сейчас отвечает'}</p>
            <p className={s.nowName}>{o.responsibleName ?? '—'}</p>
            <dl className={s.nowDl}>
              <div>
                <dt>Этап</dt>
                <dd>{o.stageName}</dd>
              </div>
              <div>
                <dt>{isIssued ? 'Выдано' : 'Передано'}</dt>
                <dd>{fmtWhen(o.issuedAt ?? o.stageStartedAt)}</dd>
              </div>
              {!isIssued && (
                <div>
                  <dt>Срок</dt>
                  <dd className={cx(o.overdue && s.nowLate)}>
                    {fmtWhen(o.stageDueAt)}
                    {stageTask && (
                      <Button variant="ghost" size="sm" onClick={() => setTaskId(stageTask.id)} style={{ marginLeft: 6 }}>
                        Изменить
                      </Button>
                    )}
                  </dd>
                </div>
              )}
            </dl>
          </Plate>

          <OrderHistory order={o} onOpenTask={setTaskId} onNewTask={() => setNewTask(true)} />

          {o.changes.length > 0 && (
            <Card id="focus-changes">
              <CardHead title="История изменений" count={o.changes.length} />
              <ol className={s.changes}>
                {o.changes.map((c) => (
                  <li key={c.id}>
                    <span>
                      <b>{c.label}</b>: <span className={s.was}>{c.oldValue ?? 'пусто'}</span> → {c.newValue ?? 'пусто'}
                    </span>
                    <span className={s.diagMeta}>
                      {c.userName ? `${c.userName}, ` : ''}
                      {fmtWhen(c.createdAt)}
                    </span>
                  </li>
                ))}
              </ol>
            </Card>
          )}

          <Card>
            <CardHead title="Файлы" count={o.attachments.length}>
              <UploadButton target={{ orderId: o.id }} onUploaded={() => inv('order')} label="Добавить" />
            </CardHead>
            {o.attachments.length ? <AttachmentList items={o.attachments} onDeleted={() => inv('order')} /> : <AttachHint />}
          </Card>
        </div>
      </div>

      <AdvanceSheet order={advanceOpen ? target : null} next={o.nextStage} onClose={() => setAdvanceOpen(false)} />
      <ReassignSheet order={reassignOpen ? target : null} correction={reassignFix} onClose={() => setReassignOpen(false)} />
      <ReopenSheet order={reopenOpen ? target : null} onClose={() => setReopenOpen(false)} />
      <StepBackSheet
        order={backOpen ? target : null}
        prev={o.prevStage}
        defaultResponsibleId={o.prevStage ? [...o.history].reverse().find((h) => h.stageId === o.prevStage!.id && h.responsibleId)?.responsibleId : null}
        onClose={() => setBackOpen(false)}
      />
      <DeviceJournalSheet device={journalOpen ? o.device : null} orderId={o.id} onClose={() => setJournalOpen(false)} />
      <OrderEditSheet order={o} open={editOpen} onClose={() => setEditOpen(false)} />
      <WorkSheet
        open={workOpen}
        onClose={() => setWorkOpen(false)}
        target={{ clientId: o.clientId, deviceId: o.device.id, orderId: o.id }}
        defaultKind="part"
        subtitle={`Заявка №${o.number}`}
      />
      <AgreedSheet
        open={agreedOpen}
        orderId={o.id}
        term={o.agreedTerm}
        sum={o.agreedSum}
        purchase={o.agreedPurchase}
        note={o.agreedNote}
        onClose={() => setAgreedOpen(false)}
      />
      <TaskSheet taskId={taskId} onClose={() => setTaskId(null)} />
      <TaskFormSheet
        open={newTask}
        onClose={() => setNewTask(false)}
        orderId={o.id}
        clientId={o.clientId}
        presetTitle={`По заявке №${o.number}: `}
      />
    </div>
  );
}

/** Что согласовали с клиентом: срок текстом и сумма. */
function AgreedSheet({
  open,
  orderId,
  term,
  sum,
  purchase,
  note,
  onClose,
}: {
  open: boolean;
  orderId: number;
  term: string | null;
  sum: number | null;
  purchase: number | null;
  note: string | null;
  onClose: () => void;
}) {
  const inv = useInvalidate();
  const toast = useToast();
  const [t, setT] = useState('');
  const [m, setM] = useState('');
  const [pp, setPp] = useState('');
  const [n, setN] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setT(term ?? '');
    setM(sum === null ? '' : String(sum));
    setPp(purchase === null ? '' : String(purchase));
    setN(note ?? '');
    setError('');
  }, [open, term, sum, purchase, note]);

  const save = async () => {
    setError('');
    const amount = m.trim() ? Number(m.replace(/\s/g, '').replace(',', '.')) : null;
    if (amount !== null && (!Number.isFinite(amount) || amount < 0)) return setError('Сумма — неотрицательное число');
    const buy = pp.trim() ? Number(pp.replace(/\s/g, '').replace(',', '.')) : null;
    if (buy !== null && (!Number.isFinite(buy) || buy < 0)) return setError('Закупочная цена — неотрицательное число');
    setBusy(true);
    try {
      await api.put(`/orders/${orderId}/agreed`, { agreedTerm: t.trim() || null, agreedSum: amount, agreedPurchase: buy, agreedNote: n.trim() || null });
      inv('order', 'orders');
      toast.success('Сохранено');
      onClose();
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Согласовано с клиентом"
      subtitle="Что сказали клиенту, о чём договорились, чего ждёте"
      width={480}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Отмена
          </Button>
          <Button onClick={save} loading={busy}>
            Сохранить
          </Button>
        </>
      }
    >
      <div className="stack">
        {error && <ErrorBox>{error}</ErrorBox>}
        <div className={formStyles.grid2}>
          <Field label="Срок" optional hint="Можно текстом: до пятницы, 3 рабочих дня" className={formStyles.span2}>
            <Input value={t} onChange={(e) => setT(e.target.value)} maxLength={200} data-autofocus />
          </Field>
          <Field label="Сумма, ₽" optional hint="Идёт в месячный Excel-отчёт">
            <Input inputMode="decimal" value={m} onChange={(e) => setM(e.target.value)} placeholder="4500" />
          </Field>
          <Field label="Закупочная цена, ₽" optional hint="Видят все сотрудники, клиент не видит">
            <Input inputMode="decimal" value={pp} onChange={(e) => setPp(e.target.value)} placeholder="2900" />
          </Field>
        </div>
        <Field label="Разговор с клиентом" optional hint="Например: озвучил 4500 ₽, предложил два варианта, клиент подумает до завтра">
          {(cp) => <Textarea {...cp} value={n} onChange={(e) => setN(e.target.value)} rows={4} maxLength={2000} />}
        </Field>
      </div>
    </Sheet>
  );
}
