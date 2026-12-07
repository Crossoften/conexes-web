// src/app/features/agencies/agencies.service.ts
import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Page } from '../../shared/models/list-page.model';
import { RawListEnvelope, toPage } from '../../shared/utils/to-page';
import { Agency, AgencyPayload, AgencyUpdatePayload } from './agencies.model';

export interface AgencyListParams {
  legalName?: string;
  status?:    string;
  skip?:      number;
  take?:      number;
}

/** ORG-CNPJ: retorno da consulta de CNPJ na Receita (mesmo contrato de /entities/cnpj). */
export interface GrantorCnpjLookup {
  cnpj: string;
  razaoSocial?: string; nomeFantasia?: string;
  logradouro?: string; numero?: string; complemento?: string;
  bairro?: string; municipio?: string; uf?: string; cep?: string;
  email?: string; telefone?: string;
}

@Injectable({ providedIn: 'root' })
export class AgenciesService {
  private http = inject(HttpClient);
  private base = `${environment.apiUrl}/v1/grantors`;

  /**
   * CV-02: link público do Portal da Transparência do órgão, gerado
   * automaticamente a partir do id. Aponta para a página do PRÓPRIO sistema
   * (mesma origem e estratégia de rota — hash), dispensando cadastro manual.
   */
  buildTransparencyUrl(id: number): string {
    // CV-02: deriva a base da URL atual do app (…/conex3s/), robusto ao base-href do deploy.
    // O app usa hash routing, então tudo antes do '#' é a base pública servida.
    const base = window.location.href.split('#')[0].replace(/[?#].*$/, '');
    return `${base}#/transparencia/orgao/${id}`;
  }

  /** ORG-CNPJ: reusa a consulta de CNPJ da Receita já disponível em /stakeholders/cnpj. */
  getCnpjData(cnpj: string): Observable<GrantorCnpjLookup> {
    const clean = cnpj.replace(/\D/g, '');
    return this.http.get<GrantorCnpjLookup>(`${environment.apiUrl}/v1/stakeholders/cnpj/${clean}`);
  }

  getAll(params: AgencyListParams = {}): Observable<Page<Agency>> {
    let httpParams = new HttpParams();
    if (params.legalName) httpParams = httpParams.set('legalName', params.legalName);
    if (params.status)    httpParams = httpParams.set('status', params.status);
    if (params.skip != null) httpParams = httpParams.set('skip', String(params.skip));
    if (params.take != null) httpParams = httpParams.set('take', String(params.take));
    return this.http
      .get<RawListEnvelope<Agency> | Agency[]>(this.base, { params: httpParams })
      .pipe(map(toPage));
  }

  getById(id: number): Observable<Agency> {
    return this.http.get<Agency>(`${this.base}/${id}`);
  }

  create(payload: AgencyPayload): Observable<Agency> {
    return this.http.post<Agency>(this.base, payload);
  }

  update(id: number, payload: AgencyUpdatePayload): Observable<Agency> {
    return this.http.patch<Agency>(`${this.base}/${id}`, payload);
  }

  delete(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/${id}`);
  }

  exportExcel(filters: { legalName?: string; status?: string } = {}): Observable<Blob> {
    let params = new HttpParams();
    if (filters.legalName) params = params.set('legalName', filters.legalName);
    if (filters.status)    params = params.set('status', filters.status);
    return this.http.get(`${this.base}/export/excel`, { params, responseType: 'blob' });
  }
}
