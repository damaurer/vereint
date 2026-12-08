import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { catchError, forkJoin, map, of } from 'rxjs';
import { RouterLink } from '@angular/router';
import { AsyncState } from '../member/async-state';
import { describeApiError } from '../api/api-client.service';
import { formatDateTime, formatMoney } from '../member/member-format';
import { auditActionLabel, auditDetails, auditTargetLabel } from '../board/board-format';
import { AdminApiService } from './admin-api.service';
import { StammtischApiService, type StammtischRoleDto } from '../stammtisch/stammtisch-api.service';
import { InviteModalComponent } from './invite-modal.component';
import type { BoardRole, PagedResponse, UserSummary } from '../auth/auth.types';
import type { AuditLogEntry, MemberProfile, MemberRemovalPreview } from '../api/api.types';
import { AuthService } from '../auth/auth.service';
import {
  AvatarBadgeComponent,
  DataTableComponent,
  ModalComponent,
  type DataTableColumn,
  RoleChipComponent,
  StatusBadgeComponent,
  type StatusTone,
} from '../ui';
import { StateComponent } from '../ui/state.component';
import { TranslatePipe } from '../i18n';
import { activeLocale, translate } from '../i18n/i18n.service';

interface AdminView {
  users: UserSummary[];
  audit: AuditLogEntry[];
}

/** Systemrollen jeder Gruppe inklusive der technischen Tablet-Rolle. */
const SYSTEM_ROLES = ['member', 'board', 'admin', 'tabletRecorder'] as const;

/** Übersetzungsschlüssel der Systemrollen; eigene Rollen zeigen ihren Namen. */
const SYSTEM_ROLE_LABELS: Record<string, string> = {
  member: 'admin.roles.member',
  board: 'admin.roles.board',
  admin: 'admin.roles.admin',
  tabletRecorder: 'admin.roles.tabletRecorder',
};

/** Eine Rolle, die sich einem Mitglied zuweisen lässt. */
interface AssignableRole {
  code: string;
  label: string;
}

/** Auswählbare Vorstands-Unterrollen (leer = keine). */
const BOARD_ROLES = ['', 'chair', 'treasurer', 'secretary', 'assessor'] as const;

/** Feste Optionen des clientseitigen Rollenfilters; eigene Rollen kommen dazu. */
const ROLE_FILTERS = [
  { value: 'all', labelKey: 'admin.members.roleFilterAll' },
  { value: 'admin', labelKey: 'admin.roles.admin' },
  { value: 'board', labelKey: 'admin.roles.board' },
  { value: 'member', labelKey: 'admin.roles.member' },
] as const;
type RoleFilter = string;

/** Seitengröße der clientseitigen Paginierung (siehe Mockup). */
const PAGE_SIZE = 6;

/** Klartext der angezeigten Mitgliederrolle in der aktiven Sprache. */
function memberRoleLabel(user: UserSummary): string {
  if (user.roles.includes('admin')) return translate('admin.roles.admin');
  switch (user.boardRole) {
    case 'chair':
      return translate('admin.roles.chair');
    case 'treasurer':
      return translate('admin.roles.treasurer');
    case 'secretary':
      return translate('admin.roles.secretary');
    case 'assessor':
      return translate('admin.roles.assessor');
    default:
      break;
  }
  if (user.roles.includes('board')) return translate('admin.roles.board');
  return translate('admin.roles.member');
}

/** Nur das Datum eines ISO-Zeitstempels (Beitrittsdatum). */
function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(activeLocale(), { dateStyle: 'medium' }).format(date);
}

/** Klartext einer Rolle: Systemrollen übersetzt, eigene Rollen mit ihrem Namen. */
function roleLabel(code: string, groupRoles: readonly StammtischRoleDto[]): string {
  const key = SYSTEM_ROLE_LABELS[code];
  if (key) return translate(key);
  return groupRoles.find((role) => role.code === code)?.name ?? code;
}

/**
 * Administrationsansicht (TICKET-026, Redesign TICKET-038): Mitglieder, Rollen
 * und Einladungen der gewählten Gruppe.
 *
 * Die Mitgliedertabelle nutzt die geteilten `ui/`-Primitive (Tabelle, Avatar,
 * Rollen-Chip, Status-Badge) mit clientseitiger Suche, Filterung und
 * Paginierung. Zuweisbar sind die System- und die eigenen Rollen der Gruppe;
 * Rollen selbst (Name, Berechtigungen) werden in den Gruppeneinstellungen gepflegt. Sämtliche `admin-api`-Aufrufe
 * bleiben unverändert; die Rollen-/Statusprüfung (`admin`) verbessert nur die
 * Navigation, die verbindliche Autorisierung erfolgt serverseitig
 * (`deny by default`), unberechtigte Aufrufe erhalten `403`. Die Ansicht wird
 * nur im Browser gerendert und gibt keine privaten Daten in SSR-HTML aus.
 */
@Component({
  selector: 'app-admin',
  imports: [StateComponent, 
    FormsModule,
    AvatarBadgeComponent,
    DataTableComponent,
    RoleChipComponent,
    StatusBadgeComponent,
    InviteModalComponent,
    ModalComponent,
    RouterLink,
    TranslatePipe,
  ],
  template: `
    <main class="page-shell">
      <section class="page-card member-card" aria-labelledby="admin-title">
        <span class="eyebrow">{{ 'admin.eyebrow' | t }}</span>
        <h1 id="admin-title">{{ 'admin.title' | t }}</h1>
        @if (groupName(); as name) {
          <p>{{ 'admin.intro' | t: { name } }} {{ 'admin.infoPanel' | t }}</p>
        } @else {
          <p>{{ 'admin.introNoName' | t }} {{ 'admin.infoPanel' | t }}</p>
        }

        @if (actionError(); as err) {
          <p class="manage-action-error" role="alert">{{ err }}</p>
        }
        @if (actionInfo(); as info) {
          <p class="manage-action-info" role="status">{{ info }}</p>
        }

        @if (load.isLoading()) {
          <vereint-state
            kind="loading"
            [title]="'common.loading' | t"
            [message]="'admin.loadingMessage' | t"
          />
        } @else if (load.isError()) {
          <vereint-state
            kind="error"
            [title]="'admin.unavailable' | t"
            [message]="load.errorMessage()"
            (retry)="reload()"
          />
        } @else if (load.data(); as view) {
          <div class="admin-toolbar">
            <div class="admin-filters">
              <label class="manage-field manage-field-grow">
                <span class="sr-only">{{ 'admin.members.search' | t }}</span>
                <input
                  name="search"
                  [ngModel]="search()"
                  (ngModelChange)="onSearch($event)"
                  [placeholder]="'admin.members.searchPlaceholder' | t"
                  [attr.aria-label]="'admin.members.search' | t"
                />
              </label>
              <label class="manage-field">
                <span class="sr-only">{{ 'admin.members.roleFilter' | t }}</span>
                <select
                  name="roleFilter"
                  [ngModel]="roleFilter()"
                  (ngModelChange)="onRoleFilter($event)"
                  [attr.aria-label]="'admin.members.roleFilter' | t"
                >
                  @for (option of roleFilters; track option.value) {
                    <option [value]="option.value">{{ option.labelKey | t }}</option>
                  }
                  @for (role of customRoles(); track role.code) {
                    <option [value]="role.code">{{ role.name }}</option>
                  }
                </select>
              </label>
            </div>
            <button type="button" class="member-button" (click)="openInvite()">
              {{ 'admin.members.invite' | t }}
            </button>
          </div>

          <h2 class="member-subtitle">{{ 'admin.members.heading' | t: { count: filteredUsers().length } }}</h2>
          <vereint-data-table
            [columns]="columns()"
            [rows]="pagedUsers()"
            [cellTemplate]="cell"
            [trackBy]="trackUser"
            [emptyLabel]="'admin.members.empty' | t"
          />

          <ng-template #cell let-user let-column="column">
            @switch (column.key) {
              @case ('name') {
                <span class="admin-name">
                  <vereint-avatar-badge [name]="user.displayName" />
                  {{ user.displayName }}
                  @if (user.disabled) { <em class="admin-disabled">{{ 'admin.members.disabledMark' | t }}</em> }
                </span>
              }
              @case ('email') {
                <span class="member-list-meta">{{ user.email ?? '—' }}</span>
              }
              @case ('role') {
                <vereint-role-chip
                  [label]="memberRoleLabel(user)"
                  [tone]="user.roles.includes('admin') ? 'accent' : 'default'"
                />
              }
              @case ('status') {
                <vereint-status-badge
                  [label]="(user.disabled ? 'admin.members.statusInactive' : 'admin.members.statusActive') | t"
                  [tone]="statusTone(user)"
                />
              }
              @case ('joined') {
                <span class="member-list-meta">{{ formatDate(user.createdAt) }}</span>
              }
              @case ('actions') {
                <span class="admin-actions">
                  @if (canManage()) {
                    <button type="button" class="member-button member-button-ghost" (click)="selectUser(user.id)">
                      {{ 'admin.members.edit' | t }}
                    </button>
                  }
                  @if (canRemove() && !user.disabled) {
                    <button
                      type="button"
                      class="member-button member-button-ghost admin-remove"
                      [attr.aria-label]="'admin.remove.buttonNamed' | t: { name: user.displayName }"
                      (click)="openRemoval(user)"
                    >
                      {{ 'admin.remove.button' | t }}
                    </button>
                  }
                </span>
              }
            }
          </ng-template>

          @if (filteredUsers().length > 0) {
            <div class="admin-pagination">
              <span class="member-list-meta">
                {{ 'admin.members.range' | t: { start: rangeStart(), end: rangeEnd(), total: filteredUsers().length } }}
              </span>
              <span class="admin-pagination-actions">
                <button
                  type="button"
                  class="member-button member-button-ghost"
                  [disabled]="page() === 0"
                  (click)="prevPage()"
                >
                  {{ 'admin.members.prev' | t }}
                </button>
                <button
                  type="button"
                  class="member-button"
                  [disabled]="page() >= totalPages() - 1"
                  (click)="nextPage()"
                >
                  {{ 'admin.members.next' | t }}
                </button>
              </span>
            </div>
          }

          @if (selectedError(); as serr) {
            <p class="manage-action-error" role="alert">{{ serr }}</p>
          }
          @if (selected(); as user) {
            <h2 class="member-subtitle">{{ 'admin.user.editTitle' | t: { name: user.displayName } }}</h2>
            <p class="member-list-meta">{{ 'admin.user.id' | t: { id: user.id } }}</p>

            <form class="manage-form" (ngSubmit)="saveRoles(user.id)">
              <fieldset class="admin-fieldset">
                <legend>{{ 'admin.user.roles' | t }}</legend>
                @for (role of assignableRoles(); track role.code) {
                  <label class="admin-check">
                    <input type="checkbox" [(ngModel)]="roleState[role.code]" [name]="'role-' + role.code" />
                    <span>{{ role.label }}</span>
                  </label>
                }
              </fieldset>
              <button type="submit" class="member-button" [disabled]="busy()">{{ 'admin.user.saveRoles' | t }}</button>
            </form>
            <p class="member-list-meta">
              {{ 'admin.user.customRolesHint' | t }}
              <a [routerLink]="groupSettingsLink">{{ 'admin.user.customRolesLink' | t }}</a>
            </p>

            <form class="manage-form manage-inline" (ngSubmit)="saveProfile(user.id)">
              <label class="manage-field">
                <span>{{ 'admin.user.boardRole' | t }}</span>
                <select name="boardRole" [(ngModel)]="boardRole">
                  @for (value of boardRoles; track value) {
                    <option [value]="value">{{ (value ? 'admin.roles.' + value : 'admin.user.noBoardRole') | t }}</option>
                  }
                </select>
              </label>
              <label class="admin-check">
                <input type="checkbox" name="drinkRecorder" [(ngModel)]="drinkRecorder" />
                <span>{{ 'admin.user.drinkRecorder' | t }}</span>
              </label>
              <button type="submit" class="member-button" [disabled]="busy()">{{ 'admin.user.saveProfile' | t }}</button>
            </form>

            <!-- Entfernen läuft über „Entfernen“ in der Liste (Rückfrage, Guthaben, Push); hier nur wieder aufnehmen. -->
            @if (user.disabled) {
              <form class="manage-form manage-inline" (ngSubmit)="toggleStatus(user.id)">
                <label class="admin-check">
                  <input type="checkbox" name="disabled" [(ngModel)]="disabled" />
                  <span>{{ 'admin.user.disabled' | t }}</span>
                </label>
                <button type="submit" class="member-button" [disabled]="busy()">{{ 'admin.user.saveStatus' | t }}</button>
              </form>
            }
          }

          <h2 class="member-subtitle">{{ 'admin.audit.heading' | t: { count: view.audit.length } }}</h2>
          @if (view.audit.length === 0) {
            <vereint-state
              kind="empty"
              [title]="'admin.audit.emptyTitle' | t"
              [message]="'admin.audit.emptyMessage' | t"
            />
          } @else {
            <ul class="member-list">
              @for (entry of view.audit; track entry.id) {
                <li class="member-list-item">
                  <span class="member-list-title">
                    {{ auditTargetLabel(entry.targetEntity) }} · {{ auditActionLabel(entry.action) }}
                  </span>
                  @if (entry.targetName) {
                    <span class="member-list-sub">
                      {{ 'board.auditMember' | t: { name: entry.targetName } }}
                      @if (entry.targetTitle) { · „{{ entry.targetTitle }}“ }
                    </span>
                  }
                  @if (auditDetails(entry.details); as details) {
                    <span class="member-chat-text">{{ details }}</span>
                  }
                  <span class="member-list-meta">
                    {{ entry.actorDisplayName ?? ('admin.audit.system' | t) }} · {{ formatDateTime(entry.createdAt) }}
                  </span>
                </li>
              }
            </ul>
          }
        }
      </section>
    </main>

    <app-admin-invite-modal [open]="inviteOpen()" (closed)="closeInvite()" />

    <vereint-modal
      [open]="removalTarget() !== null"
      [title]="'admin.remove.title' | t: { name: removalTarget()?.displayName ?? '' }"
      (closed)="closeRemoval()"
    >
      @if (removalError(); as err) {
        <p class="manage-action-error" role="alert">{{ err }}</p>
      }
      @if (removal(); as preview) {
        @if (preview.blockedReason) {
          <p class="member-hint" data-testid="removal-blocked">{{ 'admin.remove.blocked.' + preview.blockedReason | t }}</p>
          <div class="admin-remove-actions">
            <button type="button" class="member-button" (click)="closeRemoval()">{{ 'common.close' | t }}</button>
          </div>
        } @else {
          <p>{{ 'admin.remove.intro' | t: { name: preview.displayName } }}</p>
          <ul class="admin-remove-facts">
            <li>{{ 'admin.remove.keeps' | t }}</li>
            <li>{{ 'admin.remove.loses' | t }}</li>
            @if (preview.upcomingInvitations > 0) {
              <li>{{ 'admin.remove.invitations' | t: { count: preview.upcomingInvitations } }}</li>
            }
            <li>{{ 'admin.remove.notified' | t }}</li>
          </ul>
          @if (hasOpenBalance(preview)) {
            <div class="admin-remove-balance" role="alert" data-testid="removal-balance">
              <strong>
                {{
                  (isDebt(preview) ? 'admin.remove.debt' : 'admin.remove.credit')
                    | t: { amount: balanceLabel(preview) }
                }}
              </strong>
              <span>{{ 'admin.remove.balanceHint' | t }}</span>
              <label class="admin-check">
                <input type="checkbox" name="confirmBalance" [(ngModel)]="confirmBalance" />
                <span>{{ 'admin.remove.confirmBalance' | t: { amount: balanceLabel(preview) } }}</span>
              </label>
            </div>
          }
          <div class="admin-remove-actions">
            <button type="button" class="member-button member-button-ghost" (click)="closeRemoval()">
              {{ 'common.cancel' | t }}
            </button>
            <button
              type="button"
              class="member-button member-button-danger"
              data-testid="removal-confirm"
              [disabled]="busy() || (hasOpenBalance(preview) && !confirmBalance)"
              (click)="confirmRemoval(preview)"
            >
              {{ 'admin.remove.confirm' | t }}
            </button>
          </div>
        }
      } @else if (!removalError()) {
        <vereint-state kind="loading" [title]="'common.loading' | t" />
      }
    </vereint-modal>
  `,
  styles: [
    `
      .admin-toolbar {
        display: flex;
        flex-wrap: wrap;
        align-items: end;
        justify-content: space-between;
        gap: 0.75rem;
        margin: 0.75rem 0 1rem;
      }
      .admin-filters {
        display: flex;
        flex-wrap: wrap;
        gap: 0.75rem;
        flex: 1 1 20rem;
      }
      .manage-form {
        display: flex;
        flex-wrap: wrap;
        gap: 0.75rem;
        align-items: end;
        margin: 0.75rem 0 1.5rem;
      }
      .manage-field {
        display: flex;
        flex-direction: column;
        gap: 0.25rem;
        min-width: min(12rem, 100%);
      }
      .admin-filters .manage-field {
        flex: 1 1 12rem;
      }
      .manage-field-grow {
        flex: 1 1 18rem;
      }
      .manage-field input,
      .manage-field select {
        min-height: 2.75rem;
        padding: 0.5rem 0.75rem;
        border: 1px solid var(--color-border);
        border-radius: var(--radius-sm);
        background-color: var(--color-surface-raised);
        color: inherit;
        font: inherit;
        min-width: 0;
      }
      .admin-fieldset {
        display: flex;
        flex-wrap: wrap;
        gap: 0.75rem;
        border: 1px solid var(--color-border);
        border-radius: var(--radius-sm);
        padding: 0.5rem 0.75rem;
      }
      .admin-check {
        display: inline-flex;
        align-items: center;
        gap: 0.35rem;
      }
      .admin-actions {
        display: inline-flex;
        flex-wrap: wrap;
        gap: 0.5rem;
      }
      .admin-remove {
        color: var(--color-danger);
      }
      .admin-remove-facts {
        margin: 0.5rem 0 1rem;
        padding-left: 1.25rem;
      }
      .admin-remove-balance {
        display: flex;
        flex-direction: column;
        gap: 0.5rem;
        padding: 0.75rem;
        margin-bottom: 1rem;
        border: 1px solid var(--color-danger);
        border-radius: var(--radius-sm);
      }
      .admin-remove-actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: 0.5rem;
      }
      .admin-disabled {
        color: var(--color-danger);
      }
      .admin-name {
        --avatar-size: 2.25rem;
        display: inline-flex;
        align-items: center;
        gap: 0.65rem;
        font-weight: 700;
      }
      .admin-pagination {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 0.75rem;
        margin: 0.75rem 0 1.5rem;
      }
      .admin-pagination-actions {
        display: inline-flex;
        gap: 0.5rem;
      }
      .member-chat-text {
        display: block;
      }
      .manage-action-error {
        color: var(--color-danger);
        font-weight: 600;
      }
      .manage-action-info {
        color: var(--color-success);
        font-weight: 600;
      }
      .sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border: 0;
      }
    `,
  ],
})
export class AdminComponent implements OnInit, OnDestroy {
  private readonly api = inject(AdminApiService);
  private readonly groups = inject(StammtischApiService);
  private readonly auth = inject(AuthService);

  protected readonly load = new AsyncState<AdminView>();
  protected readonly selected = signal<MemberProfile | null>(null);
  protected readonly selectedError = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly actionError = signal<string | null>(null);
  protected readonly actionInfo = signal<string | null>(null);

  /** Gruppeneinstellungen, in denen eigene Rollen angelegt werden. */
  protected readonly groupSettingsLink = '/gruppe';
  protected readonly boardRoles = BOARD_ROLES;
  protected readonly roleFilters = ROLE_FILTERS;

  /** Clientseitige Tabellensteuerung (Suche/Filter/Paginierung). */
  protected readonly search = signal('');
  protected readonly roleFilter = signal<RoleFilter>('all');
  protected readonly page = signal(0);
  protected readonly inviteOpen = signal(false);

  /** Rollen, Profil und Status bearbeiten (Admin: `members.manage`/`roles.manage`). */
  protected readonly canManage = signal(false);
  /** Personen aus der Gruppe entfernen (Vorstand und Admin). */
  protected readonly canRemove = signal(false);
  /** Person, deren Entfernen gerade bestätigt wird. */
  protected readonly removalTarget = signal<UserSummary | null>(null);
  protected readonly removal = signal<MemberRemovalPreview | null>(null);
  protected readonly removalError = signal<string | null>(null);
  protected confirmBalance = false;

  /** Name der gewählten Gruppe für den Einleitungstext; `null`, solange unbekannt. */
  protected readonly groupName = signal<string | null>(null);
  /** Rollen der Gruppe (`GET /stammtisch/roles`); leer, wenn nicht ladbar. */
  protected readonly groupRoles = signal<StammtischRoleDto[]>([]);

  /** Eigene (nicht System-)Rollen der Gruppe, z. B. für den Rollenfilter. */
  protected readonly customRoles = computed(() =>
    this.groupRoles().filter((role) => !role.systemRole && !SYSTEM_ROLE_LABELS[role.code]),
  );

  /** Zuweisbare Rollen: System- und eigene Rollen der Gruppe in ihrer Reihenfolge. */
  protected readonly assignableRoles = computed<AssignableRole[]>(() => {
    const roles = this.groupRoles();
    const codes = roles.length > 0 ? roles.map((role) => role.code) : [...SYSTEM_ROLES];
    return codes.map((code) => ({ code, label: roleLabel(code, roles) }));
  });

  /** Nach Suche und Rollenfilter reduzierte Mitgliederliste. */
  protected readonly filteredUsers = computed<UserSummary[]>(() => {
    const users = this.load.data()?.users ?? [];
    const term = this.search().trim().toLowerCase();
    const role = this.roleFilter();
    return users.filter((user) => {
      const matchesTerm =
        !term ||
        user.displayName.toLowerCase().includes(term) ||
        (user.email ?? '').toLowerCase().includes(term);
      const matchesRole = role === 'all' || (user.roles as string[]).includes(role);
      return matchesTerm && matchesRole;
    });
  });

  protected readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.filteredUsers().length / PAGE_SIZE)),
  );

  /** Auf die aktuelle Seite zugeschnittene Mitglieder. */
  protected readonly pagedUsers = computed<UserSummary[]>(() => {
    const start = this.page() * PAGE_SIZE;
    return this.filteredUsers().slice(start, start + PAGE_SIZE);
  });

  protected readonly rangeStart = computed(() =>
    this.filteredUsers().length === 0 ? 0 : this.page() * PAGE_SIZE + 1,
  );

  protected readonly rangeEnd = computed(() =>
    Math.min(this.filteredUsers().length, (this.page() + 1) * PAGE_SIZE),
  );

  protected roleState: Record<string, boolean> = {};
  protected boardRole: '' | BoardRole = '';
  protected drinkRecorder = false;
  protected disabled = false;

  /** Spalten der Mitgliedertabelle (geteilte `DataTable`, Zellen via Vorlage). */
  protected readonly columns = computed<DataTableColumn<UserSummary>[]>(() => [
    { key: 'name', header: translate('admin.columns.name'), mobile: 'title' },
    { key: 'email', header: translate('admin.columns.email'), mobile: 'full' },
    { key: 'role', header: translate('admin.columns.role') },
    { key: 'status', header: translate('admin.columns.status') },
    { key: 'joined', header: translate('admin.columns.joined') },
    { key: 'actions', header: translate('admin.columns.actions'), mobile: 'action' },
  ]);

  protected readonly trackUser = (_index: number, user: UserSummary): string => user.id;

  protected readonly formatDateTime = formatDateTime;
  protected readonly formatDate = formatDate;
  protected readonly auditTargetLabel = auditTargetLabel;
  protected readonly auditActionLabel = auditActionLabel;
  protected readonly auditDetails = auditDetails;

  /** Rollen-Chip: Systemrolle wie bisher, eigene Rollen der Gruppe angehängt. */
  protected memberRoleLabel(user: UserSummary): string {
    const custom = this.customRoles()
      .filter((role) => (user.roles as string[]).includes(role.code))
      .map((role) => role.name);
    return [memberRoleLabel(user), ...custom].join(' · ');
  }

  protected statusTone(user: UserSummary): StatusTone {
    return user.disabled ? 'neutral' : 'success';
  }

  ngOnInit(): void {
    void this.loadPermissions();
    this.reload();
  }

  private async loadPermissions(): Promise<void> {
    const permissions = (await this.auth.getSession())?.permissions ?? [];
    const manage = permissions.includes('members.manage');
    this.canManage.set(manage || permissions.includes('roles.manage'));
    this.canRemove.set(manage || permissions.includes('members.remove'));
  }

  protected openRemoval(user: UserSummary): void {
    this.removalTarget.set(user);
    this.removal.set(null);
    this.removalError.set(null);
    this.confirmBalance = false;
    this.api.removalPreview(user.id).subscribe({
      next: (preview) => this.removal.set(preview),
      error: (error: unknown) => this.removalError.set(describeApiError(error)),
    });
  }

  protected closeRemoval(): void {
    this.removalTarget.set(null);
    this.removal.set(null);
    this.removalError.set(null);
  }

  protected hasOpenBalance(preview: MemberRemovalPreview): boolean {
    return Number(preview.creditBalance) !== 0;
  }

  protected isDebt(preview: MemberRemovalPreview): boolean {
    return Number(preview.creditBalance) < 0;
  }

  protected balanceLabel(preview: MemberRemovalPreview): string {
    return formatMoney(String(Math.abs(Number(preview.creditBalance))), preview.currency);
  }

  protected confirmRemoval(preview: MemberRemovalPreview): void {
    this.busy.set(true);
    this.removalError.set(null);
    this.api.removeMember(preview.userId, this.hasOpenBalance(preview) && this.confirmBalance).subscribe({
      next: () => {
        this.busy.set(false);
        this.closeRemoval();
        if (this.selected()?.id === preview.userId) this.selected.set(null);
        this.actionError.set(null);
        this.actionInfo.set(translate('admin.remove.done', { name: preview.displayName }));
        this.reload();
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.removalError.set(describeApiError(error));
      },
    });
  }

  ngOnDestroy(): void {
    this.load.destroy();
  }

  protected reload(): void {
    this.page.set(0);
    // Gruppenname und Rollen sind Beiwerk: fehlen sie, bleibt die Ansicht nutzbar.
    this.groups
      .current()
      .pipe(catchError(() => of(null)))
      .subscribe((group) => this.groupName.set(group?.name ?? null));
    this.groups
      .roles()
      .pipe(catchError(() => of(null)))
      .subscribe((data) => this.groupRoles.set(data?.roles ?? []));
    this.load.run(
      forkJoin({
        users: this.api.listUsers().pipe(map((page: PagedResponse<UserSummary>) => page.content)),
        audit: this.api.listAuditLogs().pipe(map((page) => page.content)),
      }),
    );
  }

  protected onSearch(value: string): void {
    this.search.set(value);
    this.page.set(0);
  }

  protected onRoleFilter(value: RoleFilter): void {
    this.roleFilter.set(value);
    this.page.set(0);
  }

  protected prevPage(): void {
    this.page.update((current) => Math.max(0, current - 1));
  }

  protected nextPage(): void {
    this.page.update((current) => Math.min(this.totalPages() - 1, current + 1));
  }

  protected openInvite(): void {
    this.inviteOpen.set(true);
  }

  protected closeInvite(): void {
    this.inviteOpen.set(false);
  }

  protected selectUser(userId: string): void {
    this.selectedError.set(null);
    this.selected.set(null);
    this.api.getUser(userId).subscribe({
      next: (profile) => {
        this.selected.set(profile);
        const current = new Set<string>(profile.roles);
        this.roleState = Object.fromEntries(
          this.assignableRoles().map((role) => [role.code, current.has(role.code)]),
        );
        this.boardRole = profile.boardRole ?? '';
        this.drinkRecorder = profile.drinkRecorder;
        this.disabled = profile.disabled;
      },
      error: (error: unknown) => this.selectedError.set(describeApiError(error)),
    });
  }

  private runAction(source: ReturnType<AdminApiService['getUser']>, successInfo: string): void {
    this.busy.set(true);
    this.actionError.set(null);
    this.actionInfo.set(null);
    source.subscribe({
      next: (profile) => {
        this.busy.set(false);
        this.actionInfo.set(successInfo);
        this.selected.set(profile);
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.actionError.set(describeApiError(error));
      },
    });
  }

  protected saveRoles(userId: string): void {
    const roles = this.assignableRoles()
      .map((role) => role.code)
      .filter((code) => this.roleState[code]);
    this.runAction(this.api.assignRoles(userId, { roles }), translate('admin.user.rolesSaved'));
  }

  protected saveProfile(userId: string): void {
    this.runAction(
      this.api.updateUser(userId, {
        boardRole: this.boardRole || null,
        drinkRecorder: this.drinkRecorder,
      }),
      translate('admin.user.profileSaved'),
    );
  }

  protected toggleStatus(userId: string): void {
    this.runAction(
      this.api.updateStatus(userId, { disabled: this.disabled }),
      translate('admin.user.statusSaved'),
    );
  }
}
