// src/app/features/contract-transfers/contract-transfers-list.page.ts
import { Component, inject, computed, signal, OnInit } from '@angular/core';
import { NgClass } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { ContractTransfersStore } from './contract-transfers.store';
import {
  PartnershipRow, PartnershipStatus, PartnershipDetail, PartnershipInstrumentItem,
  PartnershipReceivableItem, PartnershipFinancial,
} from './contract-transfers.model';
import { ContractTransfersService } from './contract-transfers.service';
import { FormsModule } from '@angular/forms';
import { formatBRL } from '../../shared/utils/format';
import { WORK_PLAN_STATUS_CONFIG } from '../work-plans/work-plans.model';
import { AuthService } from '../../core/auth/auth.service';
import { NotificationService } from '../../shared/services/notification.service';

/** Papéis globais autorizados a excluir/inativar contrato (regra do doc:
 *  exclusão é restrita e exige autorização de um superior). */
const DELETE_ROLES = ['Master', 'Admin'];

@Component({
  selector: 'app-contract-transfers-list',
  standalone: true,
  imports: [NgClass, RouterLink, FormsModule],
  providers: [ContractTransfersStore],
  templateUrl: './contract-transfers-list.page.html',
  styleUrl: './contract-transfers-list.page.scss',
})
export class ContractTransfersListPage implements OnInit {
  readonly store  = inject(ContractTransfersStore);
  private  router = inject(Router);
  private  auth   = inject(AuthService);
  private  notify = inject(NotificationService);
  private  svc    = inject(ContractTransfersService);

  // ── Card #803: faixa "+" (detalhe do termo) ──────────────────────────────────
  readonly details = signal<Record<number, PartnershipDetail | 'loading' | 'error'>>({});
  readonly planStatus = WORK_PLAN_STATUS_CONFIG;

  toggleExpand(id: number): void {
    this.store.toggleExpand(id);
    if (this.store.expandedIds().has(id) && !this.details()[id]) {
      this.details.update(d => ({ ...d, [id]: 'loading' }));
      this.svc.getById(id).subscribe({
        next: det => this.details.update(d => ({ ...d, [id]: det })),
        error: () => this.details.update(d => ({ ...d, [id]: 'error' })),
      });
    }
  }

  detailOf(id: number): PartnershipDetail | null {
    const d = this.details()[id];
    return d && typeof d === 'object' ? d : null;
  }
  detailState(id: number): 'loading' | 'error' | 'ok' | null {
    const d = this.details()[id];
    return !d ? null : typeof d === 'object' ? 'ok' : d;
  }

  brl(v: number | null | undefined): string { return formatBRL(v ?? 0); }
  dateBR(s: string | null | undefined): string {
    if (!s) return '—';
    const [y, m, d] = String(s).slice(0, 10).split('-');
    return d && m && y ? `${d}/${m}/${y}` : '—';
  }

  newPlanFor(id: number): void {
    this.router.navigate(['/work-plans/new'], { queryParams: { partnershipId: id } });
  }

  // ── Card #803: modais das opções do menu ─────────────────────────────────────
  readonly modal = signal<{ kind: 'instrument' | 'receivables' | 'financial'; id: number; title: string } | null>(null);
  readonly instruments = signal<PartnershipInstrumentItem[]>([]);
  readonly receivables = signal<PartnershipReceivableItem[]>([]);
  readonly financial = signal<PartnershipFinancial | null>(null);
  readonly modalLoading = signal(false);
  instrumentForm = { type: 'Aditamento', date: '', object: '', newValue: '', newEndDate: '' };

  private openModal(kind: 'instrument' | 'receivables' | 'financial', row: PartnershipRow): void {
    this.closeMenu();
    this.modal.set({ kind, id: row.id, title: [row.contractCode !== '—' ? row.contractCode : '', row.contractName].filter(Boolean).join(' — ') });
    this.modalLoading.set(true);
    if (kind === 'instrument') {
      this.instrumentForm = { type: 'Aditamento', date: '', object: '', newValue: '', newEndDate: '' };
      this.svc.getInstruments(row.id).subscribe({ next: v => { this.instruments.set(v); this.modalLoading.set(false); }, error: () => this.modalError() });
    } else if (kind === 'receivables') {
      this.svc.getReceivables(row.id).subscribe({ next: v => { this.receivables.set(v); this.modalLoading.set(false); }, error: () => this.modalError() });
    } else {
      this.financial.set(null);
      this.svc.getFinancial(row.id).subscribe({ next: v => { this.financial.set(v); this.modalLoading.set(false); }, error: () => this.modalError() });
    }
  }
  private modalError(): void {
    this.modalLoading.set(false);
    this.notify.error('Não foi possível carregar as informações do termo.');
  }
  closeModal(): void { this.modal.set(null); }

  onAddInstrument(row: PartnershipRow): void        { this.openModal('instrument', row); }
  onViewReceivables(row: PartnershipRow): void     { this.openModal('receivables', row); }
  onFinancial(row: PartnershipRow): void           { this.openModal('financial', row); }

  saveInstrument(): void {
    const m = this.modal();
    if (!m) return;
    const f = this.instrumentForm;
    if (!f.type || !f.date) { this.notify.error('Informe o tipo e a data do instrumento.'); return; }
    const value = f.newValue ? Number(String(f.newValue).replace(/[^\d,-]/g, '').replace(',', '.')) : undefined;
    this.modalLoading.set(true);
    this.svc.addInstrument(m.id, {
      type: f.type,
      date: new Date(f.date + 'T00:00:00Z').toISOString(),
      object: f.object || undefined,
      newValue: value != null && !Number.isNaN(value) ? value : undefined,
      newEndDate: f.newEndDate ? new Date(f.newEndDate + 'T00:00:00Z').toISOString() : undefined,
    }).subscribe({
      next: () => {
        this.notify.success('Instrumento adicionado ao termo.');
        this.instrumentForm = { type: 'Aditamento', date: '', object: '', newValue: '', newEndDate: '' };
        this.details.update(d => { const n = { ...d }; delete n[m.id]; return n; });
        this.svc.getInstruments(m.id).subscribe({ next: v => { this.instruments.set(v); this.modalLoading.set(false); }, error: () => this.modalError() });
      },
      error: err => {
        this.modalLoading.set(false);
        const raw = err?.error?.message ?? 'Erro ao adicionar o instrumento.';
        this.notify.error(Array.isArray(raw) ? raw.join(', ') : raw);
      },
    });
  }

  removeInstrument(instrumentId: number): void {
    const m = this.modal();
    if (!m || !window.confirm('Remover este instrumento do termo?')) return;
    this.svc.deleteInstrument(m.id, instrumentId).subscribe({
      next: () => { this.instruments.update(list => list.filter(i => i.id !== instrumentId)); this.notify.success('Instrumento removido.'); },
      error: () => this.notify.error('Erro ao remover o instrumento.'),
    });
  }

  /** Card #803: a competência é gravada pelo nome do mês em inglês ("January"). */
  monthPt(m: string | null | undefined): string {
    const map: Record<string, string> = {
      January: 'Janeiro', February: 'Fevereiro', March: 'Março', April: 'Abril', May: 'Maio', June: 'Junho',
      July: 'Julho', August: 'Agosto', September: 'Setembro', October: 'Outubro', November: 'Novembro', December: 'Dezembro',
    };
    return m ? (map[m] ?? m) : '—';
  }

  finStatus(code: string): string {
    const map: Record<string, string> = {
      Open: 'Em aberto', PartiallyPaid: 'Parcial', Paid: 'Liquidado', Cancelled: 'Cancelado', Reconciled: 'Conciliado',
      UnderReview: 'Em análise', Returned: 'Devolvido', Renegotiated: 'Renegociado',
    };
    return map[code] ?? code;
  }

  /** Menu de opções (⋯) aberto para qual linha. */
  readonly openMenuId = signal<number | null>(null);
  /** Posição (fixed) do dropdown — evita corte pelo overflow da tabela. */
  readonly menuPos = signal<{ top: number; right: number } | null>(null);

  /** Só Admin/Master podem excluir (o back também gateia com 403). */
  readonly canDelete = computed(() => DELETE_ROLES.includes(this.auth.user()?.role ?? ''));

  toggleMenu(id: number, event: Event): void {
    event.stopPropagation();
    if (this.openMenuId() === id) { this.closeMenu(); return; }
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.menuPos.set({ top: rect.bottom + 4, right: window.innerWidth - rect.right });
    this.openMenuId.set(id);
  }

  closeMenu(): void {
    this.openMenuId.set(null);
    this.menuPos.set(null);
  }

  /** Anexos: abre o contrato na aba de anexos (gerenciar arquivos). */
  onAnexos(id: number): void {
    this.closeMenu();
    this.router.navigate(['/contract-transfers', id, 'edit'], { queryParams: { tab: 'anexos' } });
  }

  onDelete(id: number): void {
    this.closeMenu();
    if (!this.canDelete()) {
      this.notify.error('Exclusão restrita: exige autorização de um superior (Admin/Master).');
      return;
    }
    if (!window.confirm('Excluir este contrato de parceria? Esta ação é restrita e não pode ser desfeita.')) return;
    this.store.delete(id);
  }


  readonly statusOptions: { label: string; value: PartnershipStatus | '' }[] = [
    { label: 'Selecione o status', value: ''         },
    { label: 'Ativo',              value: 'Active'   },
    { label: 'Pendente',           value: 'Pending'  },
    { label: 'Inativo',            value: 'Inactive' },
  ];

  readonly pageSizeOptions = [10, 25, 50];

  readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.store.filteredTotal() / this.store.pagination().pageSize))
  );

  readonly pageNumbers = computed((): (number | '...')[] => {
    const total   = this.totalPages();
    const current = this.store.pagination().page;
    const pages: (number | '...')[] = [];

    if (total <= 7) {
      for (let i = 1; i <= total; i++) pages.push(i);
      return pages;
    }
    pages.push(1);
    if (current > 3) pages.push('...');
    for (let i = Math.max(2, current - 1); i <= Math.min(total - 1, current + 1); i++) pages.push(i);
    if (current < total - 2) pages.push('...');
    pages.push(total);
    return pages;
  });

  ngOnInit(): void {
    this.store.load();
  }

  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  onSearch(value: string): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.store.setSearch(value), 400);
  }

  getSortState(col: keyof PartnershipRow): 'none' | 'asc' | 'desc' {
    const { column, direction } = this.store.sort();
    if (column !== col || !direction) return 'none';
    return direction;
  }

  goToPage(p: number | '...'): void {
    if (typeof p === 'number') this.store.setPage(p);
  }
}
