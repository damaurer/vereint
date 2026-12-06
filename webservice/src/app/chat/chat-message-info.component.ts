import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import type { ChatMessageDto, MessageInfo, MessageInfoRecipient } from '../api/api.types';
import { TranslatePipe } from '../i18n';
import { formatDateTime } from '../member/member-format';
import { AvatarBadgeComponent } from '../ui';
import { IconComponent } from '../ui/icon.component';

/**
 * Inhalt der Nachrichten-Info (wie bei bekannten Messengern): die Nachricht
 * und darunter, wer sie gelesen hat, bei wem sie zugestellt ist und bei wem
 * noch nicht. Laden und Öffnen übernimmt der Chat-Verlauf.
 */
@Component({
  selector: 'app-chat-message-info',
  imports: [AvatarBadgeComponent, IconComponent, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="chat-info" data-testid="chat-info">
      <p class="chat-info-quote">
        @if (target.message) {
          {{ target.message }}
        } @else {
          {{ 'chat.list.photo' | t }}
        }
        <time [attr.datetime]="target.createdAt">{{ formatDateTime(target.createdAt) }}</time>
      </p>
      @if (error) {
        <p class="manage-action-error" role="alert">{{ error }}</p>
      } @else if (info) {
        @for (group of groups(info); track group.status) {
          <section class="chat-info-group" [attr.data-status]="group.status">
            <h3>
              <vereint-icon [name]="group.status === 'sent' ? 'check' : 'checkDouble'" />
              {{ 'chat.info.' + group.status | t }} · {{ group.people.length }}
            </h3>
            <ul>
              @for (person of group.people; track person.userId) {
                <li>
                  <vereint-avatar-badge [name]="person.displayName" />
                  <span>{{ person.displayName }}</span>
                </li>
              }
            </ul>
          </section>
        } @empty {
          <p class="member-muted">{{ 'chat.info.nobody' | t }}</p>
        }
        <p class="chat-info-hint">{{ 'chat.info.hint' | t }}</p>
      } @else {
        <p class="member-muted">{{ 'common.loading' | t }}</p>
      }
    </div>
  `,
  styles: [
    `
      .chat-info {
        display: grid;
        gap: var(--space-2);
      }
      .chat-info-quote {
        display: grid;
        gap: 0.25rem;
        margin: 0;
        padding: 0.6rem 0.8rem;
        border-radius: var(--radius-sm);
        background-color: var(--color-surface-muted);
        white-space: pre-line;
      }
      .chat-info-quote time {
        color: var(--color-text-muted);
        font-size: 0.75rem;
      }
      .chat-info-group h3 {
        display: flex;
        align-items: center;
        gap: 0.35rem;
        margin: 0 0 0.35rem;
        font-size: 0.9rem;
        color: var(--color-text-muted);
      }
      .chat-info-group[data-status='read'] h3 {
        color: var(--color-info, #2f8fdc);
      }
      .chat-info-group ul {
        list-style: none;
        margin: 0;
        padding: 0;
        display: grid;
        gap: 0.4rem;
      }
      .chat-info-group li {
        display: flex;
        align-items: center;
        gap: 0.6rem;
      }
      .chat-info-hint {
        margin: 0;
        color: var(--color-text-muted);
        font-size: 0.8rem;
      }
    `,
  ],
})
export class ChatMessageInfoComponent {
  @Input({ required: true }) target!: ChatMessageDto;
  @Input() info: MessageInfo | null = null;
  @Input() error: string | null = null;

  protected readonly formatDateTime = formatDateTime;

  /** Gelesen, zugestellt, noch nicht zugestellt; leere Gruppen fallen weg. */
  protected groups(info: MessageInfo): { status: MessageInfoRecipient['status']; people: MessageInfoRecipient[] }[] {
    return (['read', 'delivered', 'sent'] as const)
      .map((status) => ({ status, people: info.recipients.filter((person) => person.status === status) }))
      .filter((group) => group.people.length > 0);
  }
}
