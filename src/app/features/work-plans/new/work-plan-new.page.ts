// src/app/features/work-plans/new/work-plan-new.page.ts
//
// Builder do "Novo Plano de Trabalho": paleta/índice à esquerda, canvas à direita.
// Bloco-cabeçalho fixo (Título / Órgão / Instrumento) + blocos adicionáveis,
// removíveis e reordenáveis (drag nativo). Batch 4a: blocos institucionais + dados
// do plano. Metas/Financeiro/Monitoramento/Blocos Livres + Preview/PDF nos próximos.

import { Component, OnInit, inject, signal, computed } from '@angular/core';
import { Router, RouterLink, ActivatedRoute } from '@angular/router';
import { ReactiveFormsModule, FormBuilder, FormGroup, FormArray, AbstractControl, Validators } from '@angular/forms';
import { WorkPlansService } from '../work-plans.service';
import { NotificationService } from '../../../shared/services/notification.service';
import { UploadService } from '../../../shared/services/upload.service';
import { Rubric, RubricsService } from '../../rubrics/rubrics.service';
import { formatBRL } from '../../../shared/utils/format';
import {
  WorkPlanRef,
  WorkPlanPartnershipRef,
  WorkPlanGoalPayload,
  WorkPlanDetail,
  CreateWorkPlanPayload,
} from '../work-plans.model';
import {
  BLOCK_GROUPS,
  BlockDef,
  BlockInstance,
  BlockType,
} from './work-plan-blocks.model';

/** String monetária/numérica (pt-BR) → number; vazio → undefined. */
function toNumber(value: unknown): number | undefined {
  if (value == null || value === '') return undefined;
  const cleaned = String(value).replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.');
  const n = parseFloat(cleaned);
  return Number.isNaN(n) ? undefined : n;
}

interface StepRow { step: string; place: string; period: string; startDate: string; endDate: string; }
interface AppItemRow {
  id: number | null; linkedGoal: string; linkedStep: string; expenseItem: string; inKindPayment: string;
  expenseType: string; rubricId: string; accountPlanId: string; unit: string; quantity: string; unitValue: string; totalValue: string;
}
interface InstallmentRow { installment: string | number; dueDate: string; value: string; linkedGoal: string; receivedDate: string; }

/** Card #803: opção de meta (pela posição no plano) para os selects de vínculo. */
interface GoalOption { index: number; label: string; steps: { index: number; label: string }[]; }
interface MemberRow { name: string; role: string; miniCv: string; }
interface ActionRow { goalOrAction: string; requiredInfo: string; collectionProcedure: string; collectionDate: string; responsible: string; }

/** Remove chaves com valor vazio/undefined de um objeto. */
function pruneEmpty<T extends Record<string, unknown>>(obj: T): T {
  const out = {} as Record<string, unknown>;
  for (const [k, v] of Object.entries(obj)) {
    if (v !== '' && v != null) out[k] = v;
  }
  return out as T;
}

@Component({
  selector: 'app-work-plan-new',
  standalone: true,
  imports: [RouterLink, ReactiveFormsModule],
  templateUrl: './work-plan-new.page.html',
  styleUrl: './work-plan-new.page.scss',
})
export class WorkPlanNewPage implements OnInit {
  private fb     = inject(FormBuilder);
  private router = inject(Router);
  private route  = inject(ActivatedRoute);
  private svc    = inject(WorkPlansService);
  private notify = inject(NotificationService);
  private upload = inject(UploadService);
  private rubricsSvc = inject(RubricsService);

  /** Card #803: rubricas do cadastro (lista fechada) para o plano de aplicação. */
  readonly rubrics = signal<Rubric[]>([]);

  /** UIDs de blocos Meta com upload de logo em andamento. */
  readonly goalLogoUploading = signal<Set<number>>(new Set());

  readonly groups   = BLOCK_GROUPS;
  readonly grantors = signal<WorkPlanRef[]>([]);
  readonly partnerships = signal<WorkPlanPartnershipRef[]>([]);
  readonly loading  = signal(false);
  readonly planId   = signal<number | null>(null);
  /** Card #803: "Visualizar" abre o plano só para leitura (antes levava a uma página inexistente). */
  readonly viewMode = signal(false);
  /** Status atual do plano (só leitura aqui; muda pelo menu da lista). */
  readonly currentStatus = signal<string | null>(null);
  /** Dados da organização (Minha Organização) para pré-preencher a OSC celebrante. */
  private organization: Record<string, unknown> | null = null;
  /** Revisão das metas — força o recálculo das opções de vínculo quando metas/etapas mudam. */
  private readonly goalsRev = signal(0);

  /** Blocos ativos no canvas (ordem). */
  readonly blocks = signal<BlockInstance[]>([]);

  /** FormGroup por bloco (chave = uid). */
  private forms = new Map<number, FormGroup>();
  private uidSeq = 0;
  private dragIndex: number | null = null;

  /** Bloco-cabeçalho fixo. */
  readonly headerForm: FormGroup = this.fb.group({
    title:          ['', Validators.required],
    grantorId:      ['', Validators.required],
    instrumentType: [''],
    partnershipId:  [''],
  });

  /** Instrumento escolhido no cabeçalho (objeto e vigência vêm dele, só para consulta). */
  readonly selectedPartnershipId = signal<string>('');
  readonly selectedPartnership = computed(() => {
    const id = Number(this.selectedPartnershipId());
    return id ? this.partnerships().find(p => p.id === id) ?? null : null;
  });

  ngOnInit(): void {
    this.svc.getGrantorsLookup().subscribe({
      next: rows => this.grantors.set(rows),
      error: () => this.notify.error('Erro ao carregar órgãos concessores.'),
    });
    this.svc.getPartnershipsLookup().subscribe({
      next: rows => this.partnerships.set(rows),
      error: () => this.partnerships.set([]),
    });
    this.rubricsSvc.list().subscribe({
      next: v => {
        this.rubrics.set(v);
        // Plano já carregado antes da lista: casa o texto antigo com a rubrica agora.
        const f = this.formByType('app-detailed');
        (f?.get('items') as FormArray | undefined)?.controls.forEach(c => {
          if (!c.get('rubricId')?.value) c.get('rubricId')?.setValue(this.rubricIdByName(c.get('expenseType')?.value), { emitEvent: false });
        });
      },
      error: () => this.rubrics.set([]),
    });
    this.headerForm.get('partnershipId')!.valueChanges.subscribe(v => this.selectedPartnershipId.set(v ?? ''));

    this.viewMode.set(this.route.snapshot.url.some(seg => seg.path === 'view'));

    const idParam = this.route.snapshot.paramMap.get('id');
    if (idParam) {
      const id = Number(idParam);
      this.planId.set(id);
      this.svc.getById(id).subscribe({
        next: detail => {
          this.hydrate(detail);
          if (this.viewMode()) this.lockAll();
        },
        error: () => this.notify.error('Erro ao carregar o plano de trabalho.'),
      });
    } else {
      // Card #803: o bloco da OSC celebrante passa a vir preenchido com o cadastro da organização.
      this.svc.getOrganization().subscribe({ next: org => (this.organization = org), error: () => {} });
      const preset = this.route.snapshot.queryParamMap.get('partnershipId');
      if (preset) this.headerForm.patchValue({ partnershipId: preset });
    }
  }

  /** Modo Visualizar: tudo desabilitado. */
  private lockAll(): void {
    this.headerForm.disable({ emitEvent: false });
    this.forms.forEach(f => f.disable({ emitEvent: false }));
  }

  partnershipLabel(p: WorkPlanPartnershipRef): string {
    return [p.code, p.title].filter(Boolean).join(' — ');
  }

  dateBR(s: string | null | undefined): string {
    if (!s) return '—';
    const [y, m, d] = String(s).slice(0, 10).split('-');
    return d && m && y ? `${d}/${m}/${y}` : '—';
  }

  // ── Card #803: metas e etapas para os selects de vínculo ──────────────────────

  /** Metas do plano na ordem do canvas: "Meta 1 — resultado esperado". */
  readonly goalOptions = computed<GoalOption[]>(() => {
    this.goalsRev();
    return this.blocks()
      .filter(b => b.type === 'goals')
      .map((b, i) => {
        const f = this.forms.get(b.uid)!;
        const text = String(f.get('expectedResult')?.value ?? '').trim();
        const steps = ((f.get('executionSteps') as FormArray).getRawValue() as StepRow[])
          .map((st, j) => ({ index: j + 1, label: `Etapa ${j + 1}${st.step ? ' — ' + st.step.slice(0, 40) : ''}` }));
        return { index: i + 1, label: `Meta ${i + 1}${text ? ' — ' + text.slice(0, 40) : ''}`, steps };
      });
  });

  stepsOf(goalIndex: string | number | null): { index: number; label: string }[] {
    const g = this.goalOptions().find(o => o.index === Number(goalIndex));
    return g ? g.steps : [];
  }

  /** Posição (1..n) do bloco de meta no canvas, para o título "Meta N". */
  goalNumber(uid: number): number {
    return this.blocks().filter(b => b.type === 'goals').findIndex(b => b.uid === uid) + 1;
  }

  touchGoals(): void { this.goalsRev.update(n => n + 1); }

  // ── Paleta ──────────────────────────────────────────────────────────────────

  isUsed(type: BlockType): boolean {
    return this.blocks().some(b => b.type === type);
  }

  addBlock(def: BlockDef): void {
    if (def.unique && this.isUsed(def.type)) return;
    const uid = this.pushBlock(def.type);
    if (def.type === 'celebrante' && this.organization) this.prefillCelebrante(this.forms.get(uid)!);
  }

  /** Card #803: o aviso do bloco prometia dados pré-preenchidos e nada vinha. */
  private prefillCelebrante(f: FormGroup): void {
    const o = this.organization!;
    const str = (k: string) => (o[k] == null ? '' : String(o[k]));
    const cityUf = [str('city'), str('state')].filter(Boolean).join('/');
    f.patchValue({
      name:       str('legalName'),
      cnpj:       str('cnpj'),
      zipCode:    str('zipCode'),
      address:    [str('address'), str('district'), cityUf].filter(Boolean).join(', '),
      number:     str('number'),
      complement: str('complement'),
    });
  }

  private pushBlock(type: BlockType): number {
    const uid = ++this.uidSeq;
    this.forms.set(uid, this.createForm(type));
    this.blocks.update(list => [...list, { uid, type }]);
    return uid;
  }

  removeBlock(uid: number): void {
    this.forms.delete(uid);
    this.blocks.update(list => list.filter(b => b.uid !== uid));
    this.touchGoals();
  }

  formOf(uid: number): FormGroup {
    return this.forms.get(uid)!;
  }

  titleOf(type: BlockType): string {
    for (const g of this.groups) {
      const def = g.blocks.find(b => b.type === type);
      if (def) return def.title;
    }
    return type;
  }

  /** Card #803: órgão inativo some da seleção (continua aparecendo se já for o do registro). */
  grantorOptions(): { id: number; legalName?: string; tradeName?: string; name?: string; status?: string }[] {
    const current = String(this.headerForm.get('grantorId')?.value ?? '');
    return this.grantors().filter(g => g.status !== 'Inactive' || String(g.id) === current);
  }

  refLabel(g: WorkPlanRef): string {
    return g.legalName ?? g.tradeName ?? g.name ?? String(g.id);
  }

  // ── Reordenação (drag nativo) ────────────────────────────────────────────────

  onDragStart(index: number): void {
    this.dragIndex = index;
  }

  onDrop(index: number): void {
    if (this.dragIndex === null || this.dragIndex === index) { this.dragIndex = null; return; }
    this.blocks.update(list => {
      const arr = [...list];
      const [moved] = arr.splice(this.dragIndex!, 1);
      arr.splice(index, 0, moved);
      return arr;
    });
    this.dragIndex = null;
  }

  // ── Form factory por tipo ─────────────────────────────────────────────────────

  private createForm(type: BlockType): FormGroup {
    switch (type) {
      case 'program':
        return this.fb.group({
          programNumber:  [''],
          instrumentType: [''],
        });
      case 'celebrante':
        return this.fb.group({
          name:            ['', Validators.required],
          cnpj:            ['', Validators.required],
          zipCode:         [''],
          address:         [''],
          number:          [''],
          complement:      [''],
          actionLocations: [''],
          site:            [''],
          repName:         [''],
          repJobTitle:     [''],
          repRg:           [''],
          repExpOrgan:     [''],
          repCpf:          [''],
        });
      case 'executada':
        return this.fb.group({
          name:        ['', Validators.required],
          cnpj:        ['', Validators.required],
          zipCode:     [''],
          address:     [''],
          number:      [''],
          complement:  [''],
          repName:     [''],
          repJobTitle: [''],
          repRg:       [''],
          repExpOrgan: [''],
          repCpf:      [''],
        });
      case 'responsible':
        return this.fb.group({
          name:     ['', Validators.required],
          function: [''],
          rg:       [''],
          expOrgan: [''],
          cpf:      [''],
          phone:    [''],
          email:    [''],
        });
      case 'plan-data':
        return this.fb.group({
          proposalNumber:      [''],
          object:              [''],
          specificObjects:     [''],
          executionLocation:   [''],
          realityDescription:  [''],
          targetAudience:      [''],
          activityDescription: [''],
          startDate:           [''],
          endDate:             [''],
          repassValue:         [''],
          mandatoryCounterpart: [''],
          globalValue:         [''],
        });
      case 'goals':
        return this.fb.group({
          id:                [null as number | null],
          expectedResult:    [''],
          indicator:         [''],
          verificationMeans: [''],
          quantitativeMeta:  [''],
          networkAction:     ['Nao'],
          logoUrl:           [''],
          executionSteps:    this.fb.array([this.newStep()]),
        });
      case 'app-detailed':
        return this.fb.group({
          items: this.fb.array([this.newAppItem()]),
        });
      case 'disbursement':
        return this.fb.group({
          installments: this.fb.array([this.newInstallment(1)]),
        });
      case 'app-summary':
        return this.fb.group({}); // read-only, calculado dos outros blocos
      case 'team':
        return this.fb.group({ members: this.fb.array([this.newMember()]) });
      case 'monitoring':
        return this.fb.group({ actions: this.fb.array([this.newAction()]) });
      case 'free-text':
        return this.fb.group({ title: ['', Validators.required], content: [''] });
      case 'free-table':
        return this.fb.group({
          title:   ['', Validators.required],
          columns: this.fb.array([this.newColumn('Coluna 1'), this.newColumn('Coluna 2')]),
          rows:    this.fb.array([this.newFreeRow(2)]),
        });
    }
  }

  // ── Linhas de tabelas (FormArray) ─────────────────────────────────────────────

  private newStep(): FormGroup {
    return this.fb.group({ step: [''], place: [''], period: [''], startDate: [''], endDate: [''] });
  }

  private newAppItem(): FormGroup {
    return this.fb.group({
      id:            [null as number | null],
      linkedGoal:    [''],
      linkedStep:    [''],
      expenseItem:   [''],
      inKindPayment: ['Nao'],
      expenseType:   [''],      // nome da rubrica (planos antigos guardavam texto livre aqui)
      rubricId:      [''],
      accountPlanId: [''],
      unit:          [''],
      quantity:      [''],
      unitValue:     [''],
      totalValue:    [''],
    });
  }

  private newInstallment(installment: number): FormGroup {
    // Card #803: "Recebido em" (data de crédito) — é o que alimenta o "Valor recebido" da lista.
    return this.fb.group({ installment: [installment], dueDate: [''], value: [''], linkedGoal: [''], receivedDate: [''] });
  }

  steps(uid: number): FormArray        { return this.formOf(uid).get('executionSteps') as FormArray; }
  appItems(uid: number): FormArray     { return this.formOf(uid).get('items') as FormArray; }
  installments(uid: number): FormArray { return this.formOf(uid).get('installments') as FormArray; }

  addStep(uid: number): void        { this.steps(uid).push(this.newStep()); this.touchGoals(); }
  removeStep(uid: number, i: number): void { this.steps(uid).removeAt(i); this.touchGoals(); }

  /** Rubricas ativas + a do item, se inativa (para não sumir do select na edição). */
  rubricOptions(current: string | null): Rubric[] {
    return this.rubrics().filter(r => r.status === 'Active' || String(r.id) === String(current ?? ''));
  }

  /** Contas da rubrica escolhida na linha (seleção dependente). */
  accountsOf(rubricId: string | null): { id: number; code: string; title: string }[] {
    return this.rubrics().find(r => String(r.id) === String(rubricId ?? ''))?.accounts ?? [];
  }

  onRubricChange(row: AbstractControl): void {
    const r = this.rubrics().find(x => String(x.id) === String(row.get('rubricId')?.value ?? ''));
    row.get('expenseType')?.setValue(r?.name ?? '');
    const accs = r?.accounts ?? [];
    row.get('accountPlanId')?.setValue(accs.length === 1 ? String(accs[0].id) : '');
  }

  /** Total do item = quantidade × valor unitário (calculado, como pede a especificação). */
  recalcItem(row: AbstractControl): void {
    const q = toNumber(row.get('quantity')?.value);
    const u = toNumber(row.get('unitValue')?.value);
    if (q != null && u != null) row.get('totalValue')?.setValue(formatBRL(Math.round(q * u * 100) / 100), { emitEvent: false });
  }

  // ── Logotipo da Meta (goals[].logoUrl) ──────────────────────────────────────
  goalLogoUrl(uid: number): string      { return this.formOf(uid).get('logoUrl')?.value ?? ''; }
  isGoalLogoUploading(uid: number): boolean { return this.goalLogoUploading().has(uid); }

  onGoalLogoSelected(event: Event, uid: number): void {
    const input = event.target as HTMLInputElement;
    const file  = input.files?.[0];
    if (!file) return;
    this.goalLogoUploading.update(s => new Set(s).add(uid));
    this.upload.uploadOneFile(file).subscribe({
      next: res => {
        this.formOf(uid).get('logoUrl')?.setValue(res.fileUrl);
        this.goalLogoUploading.update(s => { const n = new Set(s); n.delete(uid); return n; });
        this.notify.success('Logotipo da meta enviado.');
      },
      error: () => {
        this.goalLogoUploading.update(s => { const n = new Set(s); n.delete(uid); return n; });
        this.notify.error('Erro ao enviar o logotipo.');
      },
    });
  }

  addAppItem(uid: number): void     { this.appItems(uid).push(this.newAppItem()); }
  removeAppItem(uid: number, i: number): void { this.appItems(uid).removeAt(i); }

  addInstallment(uid: number): void {
    const arr = this.installments(uid);
    arr.push(this.newInstallment(arr.length + 1));
  }
  removeInstallment(uid: number, i: number): void {
    const arr = this.installments(uid);
    arr.removeAt(i);
    arr.controls.forEach((c, idx) => c.get('installment')?.setValue(idx + 1));
  }

  // Equipe / Monitoramento
  private newMember(): FormGroup { return this.fb.group({ name: [''], role: [''], miniCv: [''] }); }
  private newAction(): FormGroup {
    return this.fb.group({ goalOrAction: [''], requiredInfo: [''], collectionProcedure: [''], collectionDate: [''], responsible: [''] });
  }
  members(uid: number): FormArray { return this.formOf(uid).get('members') as FormArray; }
  actions(uid: number): FormArray { return this.formOf(uid).get('actions') as FormArray; }
  addMember(uid: number): void { this.members(uid).push(this.newMember()); }
  removeMember(uid: number, i: number): void { this.members(uid).removeAt(i); }
  addAction(uid: number): void { this.actions(uid).push(this.newAction()); }
  removeAction(uid: number, i: number): void { this.actions(uid).removeAt(i); }

  // Tabela Livre (colunas + linhas dinâmicas)
  private newColumn(name: string): FormGroup { return this.fb.group({ name: [name] }); }
  private newFreeRow(cols: number): FormGroup {
    return this.fb.group({ cells: this.fb.array(Array.from({ length: cols }, () => this.fb.control(''))) });
  }
  freeColumns(uid: number): FormArray { return this.formOf(uid).get('columns') as FormArray; }
  freeRows(uid: number): FormArray { return this.formOf(uid).get('rows') as FormArray; }
  rowCells(row: AbstractControl): FormArray { return row.get('cells') as FormArray; }

  addColumn(uid: number): void {
    this.freeColumns(uid).push(this.newColumn(`Coluna ${this.freeColumns(uid).length + 1}`));
    this.freeRows(uid).controls.forEach(r => (r.get('cells') as FormArray).push(this.fb.control('')));
  }
  removeColumn(uid: number, i: number): void {
    this.freeColumns(uid).removeAt(i);
    this.freeRows(uid).controls.forEach(r => (r.get('cells') as FormArray).removeAt(i));
  }
  addFreeRow(uid: number): void { this.freeRows(uid).push(this.newFreeRow(this.freeColumns(uid).length)); }
  removeFreeRow(uid: number, i: number): void { this.freeRows(uid).removeAt(i); }

  // Resumo financeiro (calculado dos blocos Dados do Plano + Aplicação Detalhado)
  private formByType(type: BlockType): FormGroup | null {
    const b = this.blocks().find(x => x.type === type);
    return b ? (this.forms.get(b.uid) ?? null) : null;
  }
  private planField(field: string): number {
    const f = this.formByType('plan-data');
    return f ? (toNumber(f.get(field)?.value) ?? 0) : 0;
  }
  summaryRepass(): number   { return this.planField('repassValue'); }
  summaryMandatory(): number { return this.planField('mandatoryCounterpart'); }
  summaryGlobal(): number   { return this.planField('globalValue'); }
  summaryItemsTotal(): number {
    const f = this.formByType('app-detailed');
    if (!f) return 0;
    const items = (f.get('items') as FormArray).getRawValue() as AppItemRow[];
    return items.reduce((sum, r) => sum + (toNumber(r.totalValue) ?? 0), 0);
  }
  fmt(v: number): string { return formatBRL(v); }

  /**
   * Card #803 (especificação 7.6): resumo por rubrica — previsto, participação no total e
   * média mensal (previsto ÷ meses da vigência do instrumento, ou do plano se não houver).
   */
  summaryByRubric(): { name: string; total: number; share: number; monthly: number | null }[] {
    const f = this.formByType('app-detailed');
    if (!f) return [];
    const items = (f.get('items') as FormArray).getRawValue() as AppItemRow[];
    const groups = new Map<string, number>();
    for (const it of items) {
      const total = toNumber(it.totalValue) ?? 0;
      if (!total) continue;
      const name = this.rubrics().find(r => String(r.id) === String(it.rubricId))?.name || it.expenseType || 'Sem rubrica';
      groups.set(name, Math.round(((groups.get(name) ?? 0) + total) * 100) / 100);
    }
    const sum = [...groups.values()].reduce((a, v) => a + v, 0);
    const months = this.vigenciaMonths();
    return [...groups.entries()].map(([name, total]) => ({
      name, total,
      share: sum ? Math.round((total / sum) * 1000) / 10 : 0,
      monthly: months ? Math.round((total / months) * 100) / 100 : null,
    }));
  }

  /** Meses da vigência (instrumento vinculado; senão, datas do bloco Dados do Plano). */
  vigenciaMonths(): number | null {
    const p = this.selectedPartnership();
    const plan = this.formByType('plan-data');
    const start = p?.startDate ?? plan?.get('startDate')?.value;
    const end = p?.endDate ?? plan?.get('endDate')?.value;
    if (!start || !end) return null;
    const a = new Date(String(start).slice(0, 10));
    const b = new Date(String(end).slice(0, 10));
    if (isNaN(a.getTime()) || isNaN(b.getTime()) || b < a) return null;
    return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth()) + 1;
  }

  // ── Submit ────────────────────────────────────────────────────────────────────

  /** Ordem/composição dos blocos + conteúdo dos blocos livres (persistido em `layout`). */
  private buildLayout(): unknown[] {
    return this.blocks().map(b => {
      const f = this.forms.get(b.uid)!;
      if (b.type === 'free-text') {
        return { type: b.type, title: f.get('title')?.value ?? '', content: f.get('content')?.value ?? '' };
      }
      if (b.type === 'free-table') {
        const columns = (f.get('columns') as FormArray).getRawValue().map((c: { name: string }) => c.name);
        const rows = (f.get('rows') as FormArray).getRawValue().map((r: { cells: string[] }) => r.cells);
        return { type: b.type, title: f.get('title')?.value ?? '', columns, rows };
      }
      return { type: b.type };
    });
  }

  // ── Edição: reconstrução dos blocos a partir da entidade ──────────────────────

  /** Plano antigo (texto livre): casa o texto com o nome de uma rubrica do cadastro. */
  private rubricIdByName(name: string | null | undefined): string {
    const n = String(name ?? '').trim().toLowerCase();
    const r = n ? this.rubrics().find(x => x.name.toLowerCase() === n) : undefined;
    return r ? String(r.id) : '';
  }

  private str(v: unknown): string { return v == null ? '' : String(v); }
  private dateOnly(s: string | null | undefined): string { return s ? String(s).slice(0, 10) : ''; }
  private parseJson(s: string | null | undefined): Array<Record<string, unknown>> {
    if (!s) return [];
    try { const v = JSON.parse(s); return Array.isArray(v) ? v : []; }
    catch { return []; }
  }

  private hydrate(d: WorkPlanDetail): void {
    this.currentStatus.set(d.status ?? null);
    this.headerForm.patchValue({
      title:          d.title ?? '',
      grantorId:      d.grantorId != null ? String(d.grantorId) : '',
      instrumentType: d.instrumentType ?? '',
      partnershipId:  d.partnershipId != null ? String(d.partnershipId) : '',
    });

    const goals = d.goals ?? [];
    const goalIndexById = new Map<number, number>();
    goals.forEach((g, i) => { if (g.id != null) goalIndexById.set(g.id, i + 1); });
    const goalRef = (id: number | null | undefined) => (id != null && goalIndexById.has(id) ? String(goalIndexById.get(id)) : '');

    // Card #803: cada bloco é remontado a partir do que foi gravado, na ORDEM salva no
    // `layout` (antes a ordem era fixa, o "Plano de Aplicação – Resumo" sumia e "Dados do
    // Programa" só voltava se o número estivesse preenchido).
    let goalCursor = 0;
    const done = new Set<BlockType>();
    const fill: Record<BlockType, (raw?: Record<string, unknown>) => void> = {
      'program': () => {
        const f = this.forms.get(this.pushBlock('program'))!;
        f.patchValue({ programNumber: d.programNumber ?? '', instrumentType: d.instrumentType ?? '' });
      },
      'plan-data': () => {
        const f = this.forms.get(this.pushBlock('plan-data'))!;
        f.patchValue({
          proposalNumber:      this.str(d.proposalNumber),
          object:              this.str(d.object),
          specificObjects:     this.str(d.specificObjects),
          executionLocation:   this.str(d.executionLocation),
          realityDescription:  this.str(d.realityDescription),
          targetAudience:      this.str(d.targetAudience),
          activityDescription: this.str(d.activityDescription),
          startDate:           this.dateOnly(d.startDate),
          endDate:             this.dateOnly(d.endDate),
          repassValue:         d.repassValue != null ? formatBRL(d.repassValue) : '',
          mandatoryCounterpart: d.mandatoryCounterpart != null ? formatBRL(d.mandatoryCounterpart) : '',
          globalValue:         d.globalValue != null ? formatBRL(d.globalValue) : '',
        });
      },
      'celebrante':  () => { const f = this.forms.get(this.pushBlock('celebrante'))!;  if (d.celebrante) f.patchValue(d.celebrante); },
      'executada':   () => { const f = this.forms.get(this.pushBlock('executada'))!;   if (d.executada) f.patchValue(d.executada); },
      'responsible': () => { const f = this.forms.get(this.pushBlock('responsible'))!; if (d.responsible) f.patchValue(d.responsible); },
      'goals': () => {
        const g = goals[goalCursor++];
        const f = this.forms.get(this.pushBlock('goals'))!;
        if (!g) return;
        f.patchValue({
          id:                g.id ?? null,
          expectedResult:    this.str(g.expectedResult),
          indicator:         this.str(g.indicator),
          verificationMeans: this.str(g.verificationMeans),
          quantitativeMeta:  g.quantitativeMeta != null ? String(g.quantitativeMeta).replace('.', ',') : '',
          networkAction:     g.networkAction ? 'Sim' : 'Nao',
          logoUrl:           this.str(g.logoUrl),
        });
        const steps = this.parseJson(g.executionSteps);
        if (steps.length) {
          const fa = f.get('executionSteps') as FormArray;
          fa.clear();
          steps.forEach(st => { const fg = this.newStep(); fg.patchValue(st); fa.push(fg); });
        }
      },
      'app-detailed': () => {
        const fa = this.forms.get(this.pushBlock('app-detailed'))!.get('items') as FormArray;
        if (!d.applicationPlans?.length) return;
        fa.clear();
        d.applicationPlans.forEach(it => {
          const fg = this.newAppItem();
          fg.patchValue({
            id:            it.id ?? null,
            linkedGoal:    goalRef(it.linkedGoalId),
            linkedStep:    it.linkedStepId != null ? String(it.linkedStepId) : '',
            expenseItem:   this.str(it.expenseItem),
            inKindPayment: it.inKindPayment ? 'Sim' : 'Nao',
            expenseType:   this.str(it.expenseType),
            rubricId:      it.rubricId != null ? String(it.rubricId) : this.rubricIdByName(it.expenseType),
            accountPlanId: it.accountPlanId != null ? String(it.accountPlanId) : '',
            unit:          this.str(it.unit),
            quantity:      it.quantity  != null ? String(it.quantity).replace('.', ',') : '',
            unitValue:     it.unitValue != null ? formatBRL(it.unitValue) : '',
            totalValue:    it.totalValue != null ? formatBRL(it.totalValue) : '',
          });
          fa.push(fg);
        });
      },
      'app-summary': () => { this.pushBlock('app-summary'); },
      'disbursement': () => {
        const fa = this.forms.get(this.pushBlock('disbursement'))!.get('installments') as FormArray;
        if (!d.reimbursements?.length) return;
        fa.clear();
        d.reimbursements.forEach((r, i) => {
          const fg = this.newInstallment(r.installment ?? i + 1);
          fg.patchValue({
            dueDate:      this.dateOnly(r.monthYear),
            value:        r.value != null ? formatBRL(r.value) : '',
            linkedGoal:   goalRef(r.linkedGoalId),
            receivedDate: this.dateOnly(r.receivedDate ?? null),
          });
          fa.push(fg);
        });
      },
      'team': () => {
        const fa = this.forms.get(this.pushBlock('team'))!.get('members') as FormArray;
        const members = this.parseJson(d.teamWorkContent);
        if (!members.length) return;
        fa.clear();
        members.forEach(m => { const fg = this.newMember(); fg.patchValue(m); fa.push(fg); });
      },
      'monitoring': () => {
        const fa = this.forms.get(this.pushBlock('monitoring'))!.get('actions') as FormArray;
        const actions = this.parseJson(d.monitoringContent);
        if (!actions.length) return;
        fa.clear();
        actions.forEach(a => { const fg = this.newAction(); fg.patchValue(a); fa.push(fg); });
      },
      'free-text': raw => {
        const f = this.forms.get(this.pushBlock('free-text'))!;
        f.patchValue({ title: this.str(raw?.['title']), content: this.str(raw?.['content']) });
      },
      'free-table': raw => {
        const f = this.forms.get(this.pushBlock('free-table'))!;
        const cols = Array.isArray(raw?.['columns']) ? raw!['columns'] as string[] : [];
        const rows = Array.isArray(raw?.['rows']) ? raw!['rows'] as string[][] : [];
        const colsFa = f.get('columns') as FormArray;
        const rowsFa = f.get('rows') as FormArray;
        colsFa.clear(); rowsFa.clear();
        cols.forEach(c => colsFa.push(this.newColumn(c)));
        if (colsFa.length === 0) colsFa.push(this.newColumn('Coluna 1'));
        rows.forEach(cells => {
          const list = cells.length ? cells : Array(colsFa.length).fill('');
          rowsFa.push(this.fb.group({ cells: this.fb.array(list.map(c => this.fb.control(c))) }));
        });
        if (rowsFa.length === 0) rowsFa.push(this.newFreeRow(colsFa.length));
      },
    };

    const layout = Array.isArray(d.layout) ? (d.layout as Array<Record<string, unknown>>) : [];
    for (const raw of layout) {
      const type = raw?.['type'] as BlockType;
      if (!type || !(type in fill)) continue;
      if (type === 'goals' && goalCursor >= goals.length) continue;
      if (type !== 'goals' && type !== 'free-text' && type !== 'free-table' && done.has(type)) continue;
      fill[type](raw);
      done.add(type);
    }

    // Planos antigos (sem layout) ou dados que o layout não cobre: entram no fim.
    const has = (t: BlockType) => done.has(t);
    if (!has('program') && d.programNumber) fill['program']();
    if (!has('plan-data') && (d.proposalNumber || d.object || d.specificObjects || d.executionLocation || d.realityDescription ||
        d.targetAudience || d.activityDescription || d.startDate || d.endDate || d.repassValue || d.mandatoryCounterpart || d.globalValue)) fill['plan-data']();
    if (!has('celebrante') && d.celebrante) fill['celebrante']();
    if (!has('executada') && d.executada) fill['executada']();
    if (!has('responsible') && d.responsible) fill['responsible']();
    while (goalCursor < goals.length) fill['goals']();
    if (!has('app-detailed') && d.applicationPlans?.length) fill['app-detailed']();
    if (!has('disbursement') && d.reimbursements?.length) fill['disbursement']();
    if (!has('team') && this.parseJson(d.teamWorkContent).length) fill['team']();
    if (!has('monitoring') && this.parseJson(d.monitoringContent).length) fill['monitoring']();
    this.touchGoals();
  }

  // ── Exportar PDF ──────────────────────────────────────────────────────────────

  exportPdf(): void {
    const id = this.planId();
    if (!id) { this.notify.info('Salve o plano antes de exportar o PDF.'); return; }
    this.svc.exportPdf(id).subscribe({
      next: blob => {
        const url  = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href     = url;
        link.download = `plano-trabalho-${id}.pdf`;
        link.click();
        URL.revokeObjectURL(url);
      },
      error: err => {
        const raw = err?.error?.message ?? 'Erro ao exportar PDF.';
        this.notify.error(Array.isArray(raw) ? raw.join(', ') : raw);
      },
    });
  }

  private allValid(): boolean {
    if (this.headerForm.invalid) return false;
    return [...this.forms.values()].every(f => f.valid);
  }

  save(): void {
    if (!this.allValid()) {
      this.headerForm.markAllAsTouched();
      this.forms.forEach(f => f.markAllAsTouched());
      this.notify.error('Preencha os campos obrigatórios (Título, Órgão e os campos marcados nos blocos).');
      return;
    }

    const h = this.headerForm.getRawValue();
    const editing = this.planId() != null;
    // Card #803: o "Salvar" não manda mais o status — reenviar "Rascunho" devolvia um plano
    // Ativo a Rascunho (Admin/Master) ou era recusado (demais perfis). Plano novo nasce
    // Rascunho pelo padrão do servidor; o status muda pelo menu da lista.
    const payload: CreateWorkPlanPayload = {
      title:          h.title,
      grantorId:      Number(h.grantorId),
      instrumentType: h.instrumentType || undefined,
      partnershipId:  h.partnershipId ? Number(h.partnershipId) : (editing ? null : undefined),
    };

    for (const block of this.blocks()) {
      const v = this.forms.get(block.uid)!.getRawValue();
      switch (block.type) {
        case 'program':
          if (v.programNumber)  payload.programNumber  = v.programNumber;
          if (v.instrumentType) payload.instrumentType = v.instrumentType;
          break;
        case 'celebrante':
          payload.celebrante = pruneEmpty(v) as CreateWorkPlanPayload['celebrante'];
          break;
        case 'executada':
          payload.executada = pruneEmpty(v) as CreateWorkPlanPayload['executada'];
          break;
        case 'responsible':
          payload.responsible = pruneEmpty(v) as CreateWorkPlanPayload['responsible'];
          break;
        case 'plan-data':
          payload.proposalNumber      = v.proposalNumber      || undefined;
          payload.object              = v.object              || undefined;
          payload.specificObjects     = v.specificObjects     || undefined;
          payload.executionLocation   = v.executionLocation   || undefined;
          payload.realityDescription  = v.realityDescription  || undefined;
          payload.targetAudience      = v.targetAudience      || undefined;
          payload.activityDescription = v.activityDescription || undefined;
          payload.startDate           = v.startDate           || undefined;
          payload.endDate             = v.endDate             || undefined;
          payload.repassValue         = toNumber(v.repassValue);
          payload.mandatoryCounterpart = toNumber(v.mandatoryCounterpart);
          payload.globalValue         = toNumber(v.globalValue);
          break;
        case 'goals': {
          const steps = (v.executionSteps as StepRow[])
            .filter(s => s.step || s.place || s.period || s.startDate || s.endDate);
          const goal = pruneEmpty({
            id:                v.id ?? undefined,
            expectedResult:    v.expectedResult,
            indicator:         v.indicator,
            verificationMeans: v.verificationMeans,
            quantitativeMeta:  toNumber(v.quantitativeMeta),
            networkAction:     v.networkAction === 'Sim',
            executionSteps:    steps.length ? JSON.stringify(steps) : '',
            logoUrl:           v.logoUrl || undefined,
          }) as WorkPlanGoalPayload;
          payload.goals = [...(payload.goals ?? []), goal];
          break;
        }
        case 'app-detailed': {
          const items = (v.items as AppItemRow[])
            .filter(r => r.expenseItem || r.expenseType || r.quantity || r.totalValue)
            .map(r => ({
              ...(r.id ? { id: r.id } : {}),
              // Card #803: a meta vai pela posição no plano; o servidor troca pelo id gravado.
              linkedGoalIndex: toNumber(r.linkedGoal),
              linkedStepId:  r.linkedGoal ? toNumber(r.linkedStep) : undefined,
              expenseItem:   r.expenseItem,
              inKindPayment: r.inKindPayment === 'Sim',
              expenseType:   r.expenseType,
              rubricId:      r.rubricId ? Number(r.rubricId) : null,
              accountPlanId: r.rubricId && r.accountPlanId ? Number(r.accountPlanId) : null,
              unit:          r.unit,
              quantity:      toNumber(r.quantity) ?? 0,
              unitValue:     toNumber(r.unitValue) ?? 0,
              totalValue:    toNumber(r.totalValue) ?? 0,
            }));
          if (items.length) payload.applicationPlans = items;
          break;
        }
        case 'disbursement': {
          const rows = (v.installments as InstallmentRow[])
            .filter(r => r.dueDate || r.value)
            .map((r, idx) => ({
              installment:  Number(r.installment) || idx + 1,
              monthYear:    r.dueDate,
              value:        toNumber(r.value) ?? 0,
              linkedGoalIndex: toNumber(r.linkedGoal),
              received:     !!r.receivedDate,
              receivedDate: r.receivedDate || undefined,
            }));
          if (rows.length) payload.reimbursements = rows;
          break;
        }
        case 'team': {
          const members = (v.members as MemberRow[]).filter(m => m.name || m.role || m.miniCv);
          if (members.length) payload.teamWorkContent = JSON.stringify(members);
          break;
        }
        case 'monitoring': {
          const actions = (v.actions as ActionRow[])
            .filter(a => a.goalOrAction || a.requiredInfo || a.collectionProcedure || a.collectionDate || a.responsible);
          if (actions.length) payload.monitoringContent = JSON.stringify(actions);
          break;
        }
        // app-summary é calculado; free-text/free-table ficam no layout.
      }
    }

    payload.layout = this.buildLayout();

    const id = this.planId();
    const request = id ? this.svc.update(id, payload) : this.svc.create(payload);

    this.loading.set(true);
    request.subscribe({
      next: () => {
        this.loading.set(false);
        this.notify.success(id ? 'Plano de trabalho atualizado com sucesso.' : 'Plano de trabalho salvo com sucesso.');
        this.router.navigate(['/work-plans']);
      },
      error: err => {
        this.loading.set(false);
        const raw = err?.error?.message ?? 'Erro ao salvar o plano de trabalho.';
        this.notify.error(Array.isArray(raw) ? raw.join(', ') : raw);
      },
    });
  }
}
