/**
 * Модалка «Оценить прогон» (§3.6, E31).
 *
 * Не переход в планировщик: модель-судья (модель прогона исключена), режимы
 * `single` / `pairwise` / `trajectory`, `run_id` эталона для pairwise,
 * конкурентность. Отправка — `POST /judge` (`createJudgeJob`), ответ — job
 * в очереди.
 *
 * Компонент самодостаточен: токен читается из `sessionStorage` тем же ключом,
 * что и в `JobsPage.tsx` / `RunsPage.tsx` (`zala.apiToken`), потому что
 * импортировать хелпер страницы нельзя.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Input,
  Modal,
  SimpleSelect,
  SimpleSelectOption,
  Typography,
  useDesignSystemTheme,
} from '@databricks/design-system';

import { ZalaApiError, createJudgeJob, listModels } from '../jobsApi';

/** Ключ sessionStorage с токеном сервиса (как в `JobsPage.tsx:40`). */
const TOKEN_STORAGE_KEY = 'zala.apiToken';

/** Токен сервиса из sessionStorage; пустая строка, если хранилище недоступно. */
export const readApiToken = (): string => {
  try {
    // eslint-disable-next-line @databricks/no-direct-storage -- ручной ввод токена вне React
    return sessionStorage.getItem(TOKEN_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
};

/** Режим судейства. */
export type JudgeKind = 'single' | 'pairwise' | 'trajectory';

/** Границы конкурентности (как в `ZalaJudgeCreate`). */
const MIN_CONCURRENCY = 1;
const MAX_CONCURRENCY = 32;

/** Конкурентность по умолчанию. */
const DEFAULT_CONCURRENCY = '4';

export interface JudgeModalProps {
  runId: string;
  /** Модель прогона: исключается из списка судей. */
  runModel: string;
  visible: boolean;
  onClose: () => void;
  onSubmitted?: (jobId: string) => void;
}

/** Модалка «Оценить прогон». */
export const JudgeModal = ({ runId, runModel, visible, onClose, onSubmitted }: JudgeModalProps) => {
  const { theme } = useDesignSystemTheme();
  const [models, setModels] = useState<string[]>([]);
  const [judgeModel, setJudgeModel] = useState('');
  // P2: `single` отмечен по умолчанию — иначе «Оценить» упирается в
  // «Выберите хотя бы один режим», и судейство молча не запускается.
  const [kinds, setKinds] = useState<JudgeKind[]>(['single']);
  const [referenceRunId, setReferenceRunId] = useState('');
  const [concurrency, setConcurrency] = useState(DEFAULT_CONCURRENCY);
  const [allowSelfJudge, setAllowSelfJudge] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!visible) {
      return undefined;
    }
    let cancelled = false;
    setError(null);
    setNotice(null);
    // Галочка не залипает: модалка не размонтируется (`RunInspector` держит её
    // смонтированной), поэтому состояние сбрасываем на каждом открытии.
    setAllowSelfJudge(false);
    listModels()
      .then((items) => {
        if (cancelled) {
          return;
        }
        // Модель прогона остаётся в списке (подпись «эта же модель»): выбрать её
        // можно только с явным флагом, иначе submit заблокирован.
        setModels(items);
        setJudgeModel((current) => (current && items.includes(current) ? current : ''));
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : String(e));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [visible, runModel]);

  const toggleKind = useCallback((kind: JudgeKind, checked: boolean) => {
    setKinds((current) => (checked ? [...current, kind] : current.filter((item) => item !== kind)));
  }, []);

  const submit = useCallback(async () => {
    const token = readApiToken().trim();
    if (!token) {
      setError('Токен не задан: сохраните токен в планировщике');
      return;
    }
    if (!judgeModel) {
      setError('Выберите модель-судью');
      return;
    }
    if (kinds.length === 0) {
      setError('Выберите хотя бы один режим');
      return;
    }
    if (kinds.includes('pairwise') && !referenceRunId.trim()) {
      setError('Укажите run_id эталона для pairwise');
      return;
    }
    const parsedConcurrency = Number(concurrency);
    if (
      !Number.isInteger(parsedConcurrency) ||
      parsedConcurrency < MIN_CONCURRENCY ||
      parsedConcurrency > MAX_CONCURRENCY
    ) {
      setError(`Конкурентность: целое число от ${MIN_CONCURRENCY} до ${MAX_CONCURRENCY}`);
      return;
    }

    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const job = await createJudgeJob(
        {
          runId,
          judgeModel,
          kinds,
          referenceRunId: kinds.includes('pairwise') ? referenceRunId.trim() : undefined,
          concurrency: parsedConcurrency,
          // §2 спеки 2026-11-10: выключенный флаг не передаётся — прежний запрет.
          ...(allowSelfJudge ? { allowSelfJudge: true } : {}),
        },
        token,
      );
      setNotice(`Job ${job.jobId} поставлен в очередь`);
      // Разрешение разовое: после отправки флаг возвращается в дефолт (off).
      setAllowSelfJudge(false);
      onSubmitted?.(job.jobId);
    } catch (e) {
      if (e instanceof ZalaApiError && e.status === 401) {
        setError('Неверный токен');
      } else {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setSubmitting(false);
    }
  }, [allowSelfJudge, concurrency, judgeModel, kinds, onSubmitted, referenceRunId, runId]);

  // Модель прогона в роли судьи: без явного флага отправка заблокирована.
  const selfJudgeBlocked = judgeModel !== '' && judgeModel === runModel && !allowSelfJudge;

  return (
    <Modal
      componentId="zala.judge.modal.dialog"
      title="Оценить прогон"
      visible={visible}
      onCancel={onClose}
      footer={null}
      size="normal"
    >
      <div
        data-component-id="zala.judge.modal"
        css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.md }}
      >
        <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}>
          <Typography.Text size="sm">Модель-судья</Typography.Text>
          <SimpleSelect
            id="zala-judge-model"
            componentId="zala.judge.model"
            value={judgeModel}
            onChange={({ target }) => setJudgeModel(target.value ?? '')}
          >
            {models.map((model) => (
              <SimpleSelectOption key={model} value={model}>
                {model === runModel ? `${model} (эта же модель)` : model}
              </SimpleSelectOption>
            ))}
          </SimpleSelect>
          {models.length === 0 && (
            <Typography.Text size="sm" color="secondary">
              Нет доступных моделей-судей
            </Typography.Text>
          )}
        </div>

        {/* §2 спеки 2026-11-10: осознанное разрешение судье оценивать свою же
            модель; без отметки действует прежний запрет (422). */}
        <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}>
          <Checkbox
            componentId="zala.judge.allow_self_judge"
            isChecked={allowSelfJudge}
            onChange={(checked) => setAllowSelfJudge(checked)}
          >
            Разрешить модели судить саму себя
          </Checkbox>
          <Typography.Text size="sm" color="secondary">
            Судья совпадёт с моделью прогона: вердикты помечаются и в рейтинг не идут.
          </Typography.Text>
        </div>

        <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}>
          <Typography.Text size="sm">Режимы</Typography.Text>
          <Checkbox
            componentId="zala.judge.kind.single"
            aria-label="single"
            isChecked={kinds.includes('single')}
            onChange={(checked) => toggleKind('single', checked)}
          >
            single — оценка ответа
          </Checkbox>
          <Checkbox
            componentId="zala.judge.kind.pairwise"
            aria-label="pairwise"
            isChecked={kinds.includes('pairwise')}
            onChange={(checked) => toggleKind('pairwise', checked)}
          >
            pairwise — сравнение с эталоном
          </Checkbox>
          <Checkbox
            componentId="zala.judge.kind.trajectory"
            aria-label="trajectory"
            isChecked={kinds.includes('trajectory')}
            onChange={(checked) => toggleKind('trajectory', checked)}
          >
            trajectory — хронология решения
          </Checkbox>
        </div>

        {kinds.includes('pairwise') && (
          <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}>
            <Typography.Text size="sm">run_id эталона</Typography.Text>
            <Input
              componentId="zala.judge.reference"
              aria-label="run_id эталона"
              value={referenceRunId}
              onChange={(event) => setReferenceRunId(event.target.value)}
            />
          </div>
        )}

        <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}>
          <Typography.Text size="sm">Конкурентность</Typography.Text>
          <Input
            componentId="zala.judge.concurrency"
            aria-label="Конкурентность"
            type="number"
            min={MIN_CONCURRENCY}
            max={MAX_CONCURRENCY}
            value={concurrency}
            onChange={(event) => setConcurrency(event.target.value)}
          />
        </div>

        {error && <Alert type="error" componentId="zala.judge.error" message={error} />}
        {notice && <Alert type="success" componentId="zala.judge.notice" message={notice} />}

        {selfJudgeBlocked && (
          <div data-component-id="zala.judge.self_judge_hint">
            <Typography.Text size="sm" color="secondary">
              Выбрана модель прогона: включите «Разрешить модели судить саму себя», иначе отправка недоступна.
            </Typography.Text>
          </div>
        )}

        <div css={{ display: 'flex', gap: theme.spacing.sm, justifyContent: 'flex-end' }}>
          <Button componentId="zala.judge.cancel" onClick={onClose}>
            Отмена
          </Button>
          <Button
            componentId="zala.judge.submit"
            type="primary"
            loading={submitting}
            disabled={selfJudgeBlocked}
            onClick={() => void submit()}
          >
            Оценить
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default JudgeModal;
