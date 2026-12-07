// src/app/features/contract-transfers/new/contract-transfer-new.page.ts
import { Component, OnInit, inject, signal } from '@angular/core';
import { Router, RouterLink, ActivatedRoute } from '@angular/router';
import { ReactiveFormsModule, FormBuilder, FormGroup, FormArray, AbstractControl, Validators } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { ContractTransfersService } from '../contract-transfers.service';
import {
  PartnershipPayload,
  PartnershipPayablePayload,
  PartnershipRef,
  PartnershipDetail,
  PartnershipResponsiblePayload,
  PartnershipAnnexPayload,
  PartnershipStatus,
  PartnershipFile,
} from '../contract-transfers.model';
import { NotificationService } from '../../../shared/services/notification.service';
import { UploadService } from '../../../shared/services/upload.service';

type ContractTab = 'DADOS' | 'CONTAS' | 'ANEXOS';

/** Converte string monetária/numérica (pt-BR) em number; vazio → undefined. */
function toNumber(value: unknown): number | undefined {
  if (value == null || value === '') return undefined;
  const cleaned = String(value).replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.');
  const n = parseFloat(cleaned);
  return Number.isNaN(n) ? undefined : n;
}

@Component({
  selector: 'app-contract-transfer-new',
  standalone: true,
  imports: [RouterLink, ReactiveFormsModule],
  templateUrl: './contract-transfer-new.page.html',
  styleUrl: './contract-transfer-new.page.scss',
})
export class ContractTransferNewPage implements OnInit {
  private fb     = inject(FormBuilder);
  private router = inject(Router);
  private route  = inject(ActivatedRoute);
  private svc    = inject(ContractTransfersService);
  private notify = inject(NotificationService);
  private upload = inject(UploadService);

  // ── Anexos (arquivos vinculados ao contrato — /files) ───────────────────────
  readonly files            = signal<PartnershipFile[]>([]);
  readonly stagedFiles      = signal<PartnershipFile[]>([]);   // CV-07: anexos segurados no cliente durante o cadastro (antes de existir id)
  readonly filesLoading     = signal(false);
  readonly fileUploading    = signal(false);
  readonly newFileUrl       = signal<string>('');
  readonly newFileKey       = signal<string>('');
  readonly newFileName      = signal<string>('');
  readonly newFileDescription = signal<string>('');

  activeTab: ContractTab = 'DADOS';

  readonly loading       = signal(false);
  readonly grantors      = signal<PartnershipRef[]>([]);
  readonly entities      = signal<PartnershipRef[]>([]);
  readonly partnershipId = signal<number | null>(null);

  readonly viewMode = signal(false);

  readonly statusOptions: { label: string; value: PartnershipStatus }[] = [
    { label: 'Ativo',    value: 'Active'   },
    { label: 'Pendente', value: 'Pending'  },
    { label: 'Inativo',  value: 'Inactive' },
  ];

  readonly contractingTypeOptions = [
    'Acordo de Cooperação',
    'Auxílio',
    'Contrato de Gestão',
    'Contribuição',
    'Termo de Convênio',
    'Subvenção',
    'Termo de Colaboração',
    'Termo de Fomento',
    'Termo de Parceria',
  ];

  readonly sourceOptions = [
    'Indefinido',
    'Recursos Do Tesouro',
    'Transferências E Convênios Estaduais - Vinculados',
    'Recursos Próprios De Fundos Especiais De Despesa - Vinculados',
    'Recursos Próprios Da Administração Indireta',
    'Transferências E Convênios Federais - Vinculados',
    'Outras Fontes De Recursos',
    'Operações De Crédito',
  ];

  readonly validationOptions = [
    'Sem Validação',
    'Validar Plano de Aplicação',
  ];

  // Competência do repasse (mês). Exibe em PT (label) e envia em inglês (value),
  // conforme o Swagger (CreatePartnershipPayableDto.competency = "January…December").
  readonly monthOptions: { label: string; value: string }[] = [
    { label: 'Janeiro',   value: 'January'   },
    { label: 'Fevereiro', value: 'February'  },
    { label: 'Março',     value: 'March'     },
    { label: 'Abril',     value: 'April'     },
    { label: 'Maio',      value: 'May'       },
    { label: 'Junho',     value: 'June'      },
    { label: 'Julho',     value: 'July'      },
    { label: 'Agosto',    value: 'August'    },
    { label: 'Setembro',  value: 'September' },
    { label: 'Outubro',   value: 'October'   },
    { label: 'Novembro',  value: 'November'  },
    { label: 'Dezembro',  value: 'December'  },
  ];

  form: FormGroup = this.fb.group({
    // -- Aba 1: Dados Gerais --
    title:                ['', Validators.required],
    concessor:            ['', Validators.required], // grantorId
    entidade:             ['', Validators.required], // entityId

    tipoContratualizacao: [''],
    gestorParceria:       [''],
    dataInicio:           [''],
    dataTermino:          [''],

    validationType:       ['', Validators.required],

    dataAssinatura:       [''],
    nroProcessoAdmin:     [''],
    nroTermo:             [''],
    nroDispensa:          [''],

    dataImpressaoAnexo1:  [''], dataLimite1: [''], tipoValidacao1: [''],
    dataImpressaoAnexo2:  [''], dataLimite2: [''], tipoValidacao2: [''],

    valorRecursoMunicipal: [''], valorRecursoEstadual: [''], valorRecursoFederal: [''],
    fonteRecursoMunicipal: [''], fonteRecursoEstadual: [''], fonteRecursoFederal: [''],
    contaRecursoMunicipal: [''], contaRecursoEstadual: [''], contaRecursoFederal: [''],

    valorTotal:           [''],
    objeto:               [''],

    ocultarPortal:        ['Nao'],
    qtdeDiasPrestacao:    [''],
    qtdeDiasAnalise:      [''],

    comissaoMonitoramento: [''],
    leiAutorizadora:       [''],
    status:                ['Active' as PartnershipStatus],

    responsaveis:         [''],
    responsaveisFisc:     [''],
    secretaria:           [''],
    emendaParlamentar:    [''],

    // -- Aba 2: Cronograma de Repasses --
    receiptType:          ['Unico'],   // Único | Recorrente (UI — não persiste no back)
    installmentsCount:    [''],        // nº de repasses (quando Recorrente)
    manualSchedule:       [false],     // "Definir valor e data manualmente"
    payables:             this.fb.array([this.newPayable(1)]),
  });

  ngOnInit(): void {
    this.svc.getGrantorsLookup().subscribe({
      next: rows => this.grantors.set(rows),
      error: () => this.notify.error('Erro ao carregar órgãos concessores.'),
    });
    this.svc.getEntitiesLookup().subscribe({
      next: rows => this.entities.set(rows),
      error: () => this.notify.error('Erro ao carregar entidades.'),
    });

    this.viewMode.set(!!this.route.snapshot.data['view']);

    const idParam = this.route.snapshot.paramMap.get('id');
    if (idParam) {
      const id = Number(idParam);
      this.partnershipId.set(id);
      this.svc.getById(id).subscribe({
        next: detail => {
          this.hydrate(detail);
          if (this.viewMode()) this.form.disable();
        },
        error: () => this.notify.error('Erro ao carregar a parceria.'),
      });
      this.loadFiles(id);
    }

    // Abre direto na aba de Anexos quando vier da ação "Anexos" da lista.
    if (this.route.snapshot.queryParamMap.get('tab') === 'anexos') {
      this.activeTab = 'ANEXOS';
    }
  }

  // ── Anexos (arquivos vinculados — /files) ───────────────────────────────────

  private loadFiles(id: number): void {
    this.filesLoading.set(true);
    this.svc.getFiles(id).subscribe({
      next: files => { this.files.set(files); this.filesLoading.set(false); },
      error: () => { this.filesLoading.set(false); /* endpoint pode não existir ainda */ },
    });
  }

  onAnexoSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file  = input.files?.[0];
    if (!file) return;
    this.fileUploading.set(true);
    this.upload.uploadOneFile(file).subscribe({
      next: res => {
        this.fileUploading.set(false);
        this.newFileUrl.set(res.fileUrl);
        this.newFileKey.set(res.fileKey);
        this.newFileName.set(file.name);
        this.notify.success('Arquivo enviado. Informe a descrição e clique em Adicionar.');
      },
      error: () => {
        this.fileUploading.set(false);
        this.notify.error('Erro ao enviar o arquivo.');
      },
    });
  }

  addAnexo(): void {
    const id = this.partnershipId();
    if (!this.newFileUrl()) {
      this.notify.error('Selecione um arquivo antes de adicionar.');
      return;
    }
    const anexo = {
      fileUrl:     this.newFileUrl(),
      fileKey:     this.newFileKey(),
      description: this.newFileDescription() || undefined,
    };
    const limpar = () => {
      this.newFileUrl.set(''); this.newFileKey.set(''); this.newFileName.set(''); this.newFileDescription.set('');
    };
    // CV-07: cadastro novo (sem id) → segura o anexo no cliente; é associado ao salvar a parceria.
    if (!id) {
      const nome = this.newFileName();
      this.stagedFiles.update(list => [...list, { id: -(list.length + 1), fileName: nome, ...anexo } as PartnershipFile]);
      this.notify.success('Anexo adicionado — será salvo junto com a parceria.');
      limpar();
      return;
    }
    this.svc.addFile(id, anexo).subscribe({
      next: () => {
        this.notify.success('Anexo adicionado.');
        limpar();
        this.loadFiles(id);
      },
      error: err => {
        const raw = err?.error?.message ?? 'Erro ao adicionar o anexo.';
        this.notify.error(Array.isArray(raw) ? raw.join(', ') : raw);
      },
    });
  }

  removeAnexo(fileId: number): void {
    const id = this.partnershipId();
    if (!id) { this.stagedFiles.update(list => list.filter(f => f.id !== fileId)); return; }
    if (!window.confirm('Remover este anexo?')) return;
    this.svc.deleteFile(id, fileId).subscribe({
      next: () => { this.notify.success('Anexo removido.'); this.loadFiles(id); },
      error: err => {
        const raw = err?.error?.message ?? 'Erro ao remover o anexo.';
        this.notify.error(Array.isArray(raw) ? raw.join(', ') : raw);
      },
    });
  }

  // ── Edição: hidratar o form ───────────────────────────────────────────────────

  private dstr(s: string | null | undefined): string { return s ? String(s).slice(0, 10) : ''; }
  private nstr(n: number | null | undefined): string { return n != null ? String(n) : ''; }
  /** Card #803: valor em reais para o campo de texto ("1.500,50"). Antes ia "1500.5", que o
   *  toNumber lê como 15005 — editar e salvar multiplicava por 10 todo valor com centavos. */
  private mstr(n: number | null | undefined): string {
    return n != null ? Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
  }

  /** ISO (yyyy-mm-dd…) → dd/mm/aaaa para exibição nos campos mascarados. */
  private dbr(value: string | null | undefined): string {
    if (!value) return '';
    const m = String(value).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
  }

  /** Converte data para ISO 8601 (UTC). Tolerante a formatos: `dd/mm/aaaa`,
   *  `ddmmaaaa` (8 dígitos crus), ISO `yyyy-mm-dd…` e espaços em volta.
   *  Vazio / inválido → undefined. */
  private toIso(value: string | null | undefined): string | undefined {
    if (value == null) return undefined;
    const s = String(value).trim();
    if (!s) return undefined;

    let y: number, mo: number, d: number;

    const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);        // já ISO (yyyy-mm-dd…)
    const br  = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);     // dd/mm/aaaa
    const raw = s.replace(/\D/g, '');                       // só dígitos

    if (iso) {
      y = +iso[1]; mo = +iso[2]; d = +iso[3];
    } else if (br) {
      d = +br[1]; mo = +br[2]; y = +br[3];
    } else if (raw.length === 8) {                          // ddmmaaaa
      d = +raw.slice(0, 2); mo = +raw.slice(2, 4); y = +raw.slice(4);
    } else {
      return undefined;
    }

    const date = new Date(Date.UTC(y, mo - 1, d));
    return isNaN(date.getTime()) ? undefined : date.toISOString();
  }

  /** Máscara dd/mm/aaaa aplicada ao control informado (linhas do cronograma).
   *  Escreve exclusivamente via `control.setValue` (que sincroniza o input) para
   *  garantir que o VALOR DO MODELO seja sempre o mascarado — evita a dessincronia
   *  (input mostra a data, mas o FormControl fica vazio) em linhas dinâmicas. */
  applyDateMask(event: Event, control: AbstractControl | null): void {
    const input  = event.target as HTMLInputElement;
    const digits = input.value.replace(/\D/g, '').slice(0, 8);
    let masked = digits;
    if (digits.length > 4)      masked = `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
    else if (digits.length > 2) masked = `${digits.slice(0, 2)}/${digits.slice(2)}`;
    if (control) {
      control.setValue(masked);
    } else {
      input.value = masked;
    }
  }

  private hydrate(d: PartnershipDetail): void {
    const resp = d.responsibles ?? [];
    const anx  = d.annexes ?? [];

    this.form.patchValue({
      title:                 d.title ?? '',
      concessor:             d.grantorId != null ? String(d.grantorId) : '',
      entidade:              d.entityId != null ? String(d.entityId) : '',
      tipoContratualizacao:  d.contractingType ?? '',
      validationType:        d.validationType ?? '',
      gestorParceria:        d.manager ?? '',
      dataInicio:            this.dbr(d.startDate),
      dataTermino:           this.dbr(d.endDate),
      dataAssinatura:        this.dbr(d.signatureDate),
      nroProcessoAdmin:      d.adminProcessNumber ?? '',
      nroTermo:              d.termNumber ?? '',
      nroDispensa:           d.dispensationNumber ?? '',
      dataImpressaoAnexo1:   this.dbr(anx[0]?.printDate),
      dataLimite1:           this.dbr(anx[0]?.deadlineDate),
      tipoValidacao1:        anx[0]?.validationType ?? '',
      dataImpressaoAnexo2:   this.dbr(anx[1]?.printDate),
      dataLimite2:           this.dbr(anx[1]?.deadlineDate),
      tipoValidacao2:        anx[1]?.validationType ?? '',
      valorRecursoMunicipal: this.mstr(d.municipalValue),
      valorRecursoEstadual:  this.mstr(d.stateValue),
      valorRecursoFederal:   this.mstr(d.federalValue),
      fonteRecursoMunicipal: d.municipalSource ?? '',
      fonteRecursoEstadual:  d.stateSource ?? '',
      fonteRecursoFederal:   d.federalSource ?? '',
      contaRecursoMunicipal: d.municipalAccount ?? '',
      contaRecursoEstadual:  d.stateAccount ?? '',
      contaRecursoFederal:   d.federalAccount ?? '',
      valorTotal:            this.mstr(d.totalValue),
      objeto:                d.object ?? '',
      ocultarPortal:         d.hideTransparency ? 'Sim' : 'Nao',
      qtdeDiasPrestacao:     this.nstr(d.accountRenderingQty),
      qtdeDiasAnalise:       this.nstr(d.analysisDaysQty),
      comissaoMonitoramento: d.monitoringCommission ?? '',
      leiAutorizadora:       d.authorizedLaw ?? '',
      status:                d.status ?? 'Active',
      responsaveis:          resp.find(r => r.type === 'Responsável')?.name ?? '',
      responsaveisFisc:      resp.find(r => r.type === 'Fiscalização')?.name ?? '',
      secretaria:            d.department ?? '',
      emendaParlamentar:     d.parliamentaryExemplar ?? '',
    });

    if (d.payables?.length) {
      this.payables.clear();
      d.payables.forEach((p, i) => {
        this.payables.push(this.newPayable(
          p.installment ?? i + 1,
          p.competency ?? '',
          String(p.dueDate ?? '').slice(0, 10), // Card #768 (item 68): campo de calendário (yyyy-mm-dd)
          this.mstr(p.value),
          p.receivedDate ? String(p.receivedDate).slice(0, 10) : '',
        ));
      });
    }
    // Card #803: o servidor grava "Tipo de recebimento", "Número de repasses" e "Definir valor
    // e data manualmente"; a tela não mandava e, ao reabrir, deduzia pelo nº de linhas.
    if (d.receiptType || d.payables?.length) {
      const recurring = d.receiptType ? d.receiptType === 'Recurring' : (d.payables?.length ?? 0) > 1;
      this.form.patchValue({
        receiptType:       recurring ? 'Recorrente' : 'Unico',
        installmentsCount: d.installmentsCount != null ? String(d.installmentsCount) : recurring ? String(d.payables?.length ?? '') : '',
        manualSchedule:    !!d.manualSchedule,
      });
    }
  }

  // ── Parcelas (payables) ─────────────────────────────────────────────────────

  get payables(): FormArray {
    return this.form.get('payables') as FormArray;
  }

  private newPayable(installment: number, competency = '', dueDate = '', value: string | number = '', receivedDate = ''): FormGroup {
    return this.fb.group({
      installment:  [installment],
      competency:   [competency],
      dueDate:      [dueDate],
      value:        [value],
      // Card #803: data de crédito. Antes o cronograma era regravado sem ela e toda parcela
      // recebida voltava a "Prevista" (zerando o Valor recebido) a cada edição do termo.
      receivedDate: [receivedDate],
    });
  }

  addPayable(): void {
    this.payables.push(this.newPayable(this.payables.length + 1));
  }

  removePayable(index: number): void {
    this.payables.removeAt(index);
    // Renumera a sequência interna (installment) das linhas restantes.
    this.payables.controls.forEach((ctrl, i) => ctrl.get('installment')?.setValue(i + 1));
  }

  /** Gera o cronograma de repasses a partir do Tipo de recebimento.
   *  - Único: 1 linha com o valor total.
   *  - Recorrente: N linhas; se não for manual, distribui o valor total e
   *    pré-seleciona as competências (meses) em sequência. */
  generateSchedule(): void {
    const type   = this.form.get('receiptType')?.value;
    const total  = toNumber(this.form.get('valorTotal')?.value) ?? 0;

    // Card #803: gerar de novo apagava, sem aviso, parcelas que já tinham data de crédito.
    const credited = (this.payables.getRawValue() as { receivedDate?: string }[]).filter(p => p.receivedDate).length;
    if (credited && !window.confirm(`${credited} parcela(s) já têm data de crédito. Gerar o cronograma de novo apaga essas datas. Continuar?`)) return;

    this.payables.clear();

    if (type !== 'Recorrente') {
      this.payables.push(this.newPayable(1, '', '', total ? this.mstr(total) : ''));
      return;
    }

    const count  = Math.max(1, Number(this.form.get('installmentsCount')?.value) || 0);
    const manual = this.form.get('manualSchedule')?.value === true;
    const per    = manual || !total ? '' : this.mstr(this.round2(total / count));

    for (let i = 0; i < count; i++) {
      const competency = manual ? '' : this.monthOptions[i % 12].value;
      this.payables.push(this.newPayable(i + 1, competency, '', per));
    }
  }

  private round2(n: number): number { return Math.round(n * 100) / 100; }

  /** Card #803: órgão inativo some da seleção (continua aparecendo se já for o do registro). */
  grantorOptions(): { id: number; legalName?: string; tradeName?: string; name?: string; status?: string }[] {
    const current = String(this.form.get('concessor')?.value ?? '');
    return this.grantors().filter(g => g.status !== 'Inactive' || String(g.id) === current);
  }

  refLabel(ref: PartnershipRef): string {
    return ref.legalName ?? ref.tradeName ?? ref.name ?? String(ref.id);
  }

  setTab(tab: ContractTab): void {
    this.activeTab = tab;
  }

  resetForm(): void {
    this.form.reset({ ocultarPortal: 'Nao', status: 'Active', receiptType: 'Unico', manualSchedule: false });
    this.payables.clear();
    this.payables.push(this.newPayable(1));
    this.activeTab = 'DADOS';
  }

  onSubmit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      const requiredLabels: Record<string, string> = {
        title:          'Título da parceria',
        concessor:      'Concessor',
        entidade:       'Entidade',
        validationType: 'Tipo de Validação do Lançamento',
      };
      const missing = Object.keys(requiredLabels).filter(k => this.form.get(k)?.invalid);
      this.activeTab = 'DADOS';
      this.notify.error(
        'Preencha os campos obrigatórios: ' +
        (missing.length ? missing.map(k => requiredLabels[k]).join(', ') : 'verifique o formulário') + '.'
      );
      return;
    }

    const v = this.form.getRawValue();

    const responsibles: PartnershipResponsiblePayload[] = [];
    if (v.responsaveis)     responsibles.push({ type: 'Responsável',  name: v.responsaveis });
    if (v.responsaveisFisc) responsibles.push({ type: 'Fiscalização', name: v.responsaveisFisc });

    const annexes: PartnershipAnnexPayload[] = [];
    const a1 = { printDate: this.toIso(v.dataImpressaoAnexo1), deadlineDate: this.toIso(v.dataLimite1), validationType: v.tipoValidacao1 || undefined };
    const a2 = { printDate: this.toIso(v.dataImpressaoAnexo2), deadlineDate: this.toIso(v.dataLimite2), validationType: v.tipoValidacao2 || undefined };
    if (a1.printDate || a1.deadlineDate || a1.validationType) annexes.push(a1);
    if (a2.printDate || a2.deadlineDate || a2.validationType) annexes.push(a2);

    // Cronograma: o back exige dueDate obrigatório e em ISO 8601. Consideramos
    // "com conteúdo" as linhas que tenham mês, valor ou data; todas elas precisam
    // de uma data válida (dd/mm/aaaa) — senão bloqueamos com aviso claro.
    const scheduleRows = (v.payables as { competency: string; dueDate: string; value: string; receivedDate: string }[])
      .filter(p => p.competency || p.value || p.dueDate);

    if (scheduleRows.some(p => !this.toIso(p.dueDate))) {
      this.activeTab = 'CONTAS';
      this.notify.error('Há linhas do cronograma com data de vencimento inválida. Use o formato dd/mm/aaaa.');
      return;
    }

    const payables: PartnershipPayablePayload[] = scheduleRows.map((p, i) => ({
      installment: i + 1,
      competency:  p.competency || undefined,
      dueDate:     this.toIso(p.dueDate)!,
      value:       toNumber(p.value) ?? 0,
      received:    !!p.receivedDate,
      receivedDate: this.toIso(p.receivedDate),
    }));

    // Card #803: na edição, campo apagado vai como null (antes não ia, e o valor antigo ficava).
    const editing = this.partnershipId() != null;
    const txt = (x: unknown) => (x ? x : editing ? null : undefined) as any;
    const payload: PartnershipPayload = {
      title:                 v.title,
      manager:               txt(v.gestorParceria),
      startDate:             txt(this.toIso(v.dataInicio)),
      endDate:               txt(this.toIso(v.dataTermino)),
      signatureDate:         txt(this.toIso(v.dataAssinatura)),
      adminProcessNumber:    txt(v.nroProcessoAdmin),
      termNumber:            txt(v.nroTermo),
      dispensationNumber:    txt(v.nroDispensa),
      municipalValue:        toNumber(v.valorRecursoMunicipal) ?? (editing ? 0 : undefined) as any,
      stateValue:            toNumber(v.valorRecursoEstadual) ?? (editing ? 0 : undefined) as any,
      federalValue:          toNumber(v.valorRecursoFederal) ?? (editing ? 0 : undefined) as any,
      municipalSource:       txt(v.fonteRecursoMunicipal),
      stateSource:           txt(v.fonteRecursoEstadual),
      federalSource:         txt(v.fonteRecursoFederal),
      municipalAccount:      txt(v.contaRecursoMunicipal),
      stateAccount:          txt(v.contaRecursoEstadual),
      federalAccount:        txt(v.contaRecursoFederal),
      totalValue:            toNumber(v.valorTotal) ?? (editing ? 0 : undefined) as any,
      object:                txt(v.objeto),
      hideTransparency:      v.ocultarPortal === 'Sim',
      accountRenderingQty:   toNumber(v.qtdeDiasPrestacao) ?? (editing ? 0 : undefined) as any,
      analysisDaysQty:       toNumber(v.qtdeDiasAnalise) ?? (editing ? 0 : undefined) as any,
      monitoringCommission:  txt(v.comissaoMonitoramento),
      authorizedLaw:         txt(v.leiAutorizadora),
      parliamentaryExemplar: txt(v.emendaParlamentar),
      status:                v.status as PartnershipStatus,
      validationType:        txt(v.validationType),
      contractingType:       txt(v.tipoContratualizacao),
      department:            txt(v.secretaria),
      grantorId:             Number(v.concessor),
      entityId:              Number(v.entidade),
      responsibles,
      payables,
      annexes:               annexes.length ? annexes : (editing ? [] : undefined),
      receiptType:           v.receiptType === 'Recorrente' ? 'Recurring' : 'Single',
      installmentsCount:     v.receiptType === 'Recorrente' ? (Number(v.installmentsCount) || payables.length || undefined) : undefined,
      manualSchedule:        !!v.manualSchedule,
    };

    const id = this.partnershipId();
    const request = id ? this.svc.update(id, payload) : this.svc.create(payload);

    this.loading.set(true);
    request.subscribe({
      next: (saved: any) => {
        const finish = () => {
          this.loading.set(false);
          this.notify.success(id ? 'Parceria atualizada com sucesso.' : 'Parceria cadastrada com sucesso.');
          this.router.navigate(['/contract-transfers']);
        };
        // CV-07: ao criar, associa os anexos que ficaram segurados no cliente durante o cadastro.
        const staged = this.stagedFiles();
        if (!id && staged.length && saved?.id) {
          forkJoin(staged.map(f => this.svc.addFile(saved.id, {
            fileUrl: f.fileUrl, fileKey: (f as any).fileKey, description: f.description || undefined,
          }))).subscribe({
            next: finish,
            // Card #803: antes a falha ao vincular um anexo passava calada, com mensagem de sucesso.
            error: () => {
              this.loading.set(false);
              this.notify.error('A parceria foi salva, mas um ou mais anexos não foram vinculados. Abra a aba Anexos e envie de novo.');
              this.router.navigate(['/contract-transfers', saved.id, 'edit'], { queryParams: { tab: 'anexos' } });
            },
          });
        } else {
          finish();
        }
      },
      error: err => {
        this.loading.set(false);
        const raw = err?.error?.message ?? 'Erro ao salvar parceria. Tente novamente.';
        this.notify.error(Array.isArray(raw) ? raw.join(', ') : raw);
      },
    });
  }
}
