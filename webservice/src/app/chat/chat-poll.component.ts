import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, signal } from '@angular/core';
import type { ChatPoll, ChatPollOption } from '../api/api.types';
import { TranslatePipe } from '../i18n';
import { formatShortDateTime } from '../member/member-format';
import { IconComponent } from '../ui/icon.component';

/**
 * Umfrage in einer Chat-Blase: Frage, Antworten mit Balken und Zahlen,
 * eigene Auswahl zum Antippen. Die Ergebnisse sieht jede Person sofort, auch
 * vor der eigenen Stimme (wie bei bekannten Messengern).
 *
 * - Einfachauswahl: Antippen wählt die Antwort, nochmals Antippen nimmt die
 *   Stimme zurück.
 * - Mehrfachauswahl: jede Antwort schaltet sich einzeln um.
 * - Bei nicht anonymen Umfragen zeigt „Stimmen ansehen“ die Namen.
 *
 * Die Komponente meldet nur die gewünschte Auswahl ([vote]) bzw. das Beenden
 * ([closePoll]); senden und den Serverstand übernehmen macht der Chat.
 */
@Component({
  selector: 'app-chat-poll',
  imports: [IconComponent, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="chat-poll" data-testid="chat-poll" [class.is-closed]="poll.closed">
      <p class="chat-poll-question">
        <vereint-icon name="poll" />
        <strong>{{ question }}</strong>
      </p>
      <p class="chat-poll-mode">
        {{ (poll.multipleChoice ? 'chat.poll.modeMultiple' : 'chat.poll.modeSingle') | t }}
        @if (poll.anonymous) {
          <span aria-hidden="true">·</span> {{ 'chat.poll.anonymous' | t }}
        }
      </p>
      <ul class="chat-poll-options">
        @for (option of poll.options; track option.index) {
          <li>
            <button
              type="button"
              class="chat-poll-option"
              data-testid="chat-poll-option"
              [class.is-chosen]="option.votedByMe"
              [attr.aria-pressed]="option.votedByMe"
              [attr.aria-label]="'chat.poll.optionLabel' | t: { label: option.label, count: option.votes }"
              [disabled]="!canVote || busy || poll.closed"
              (click)="choose(option)"
            >
              <span class="chat-poll-bar" [style.width.%]="share(option)" aria-hidden="true"></span>
              <span class="chat-poll-check" [class.is-round]="!poll.multipleChoice" aria-hidden="true">
                @if (option.votedByMe) {
                  <vereint-icon name="check" />
                }
              </span>
              <span class="chat-poll-label">{{ option.label }}</span>
              <span class="chat-poll-count">{{ option.votes }}</span>
            </button>
            @if (showVoters() && option.voterNames?.length) {
              <p class="chat-poll-voters">{{ option.voterNames!.join(', ') }}</p>
            }
          </li>
        }
      </ul>
      <p class="chat-poll-foot">
        <span>{{ 'chat.poll.voters' | t: { count: poll.voters } }}</span>
        @if (poll.closed) {
          <span aria-hidden="true">·</span>
          <span class="chat-poll-state">{{ 'chat.poll.closed' | t }}</span>
        } @else if (poll.closesAt) {
          <span aria-hidden="true">·</span>
          <span>{{ 'chat.poll.closesAt' | t: { time: formatShortDateTime(poll.closesAt) } }}</span>
        }
      </p>
      @if (!poll.anonymous && poll.voters > 0) {
        <button type="button" class="chat-poll-link" (click)="showVoters.set(!showVoters())">
          {{ (showVoters() ? 'chat.poll.hideVoters' : 'chat.poll.showVoters') | t }}
        </button>
      }
      @if (poll.canClose && !poll.closed) {
        @if (confirmClose()) {
          <span class="chat-poll-confirm" role="group">
            {{ 'chat.poll.closeConfirm' | t }}
            <button type="button" class="chat-poll-link" [disabled]="busy" (click)="confirmClose.set(false); closePoll.emit()">
              {{ 'chat.poll.closeYes' | t }}
            </button>
            <button type="button" class="chat-poll-link" (click)="confirmClose.set(false)">{{ 'common.cancel' | t }}</button>
          </span>
        } @else {
          <button type="button" class="chat-poll-link" data-testid="chat-poll-close" (click)="confirmClose.set(true)">
            {{ 'chat.poll.close' | t }}
          </button>
        }
      }
    </div>
  `,
  styles: [
    `
      .chat-poll {
        display: grid;
        gap: 0.5rem;
        min-width: 0;
        padding-top: 0.15rem;
      }
      .chat-poll-question {
        display: flex;
        gap: 0.45rem;
        align-items: baseline;
        margin: 0;
        color: var(--color-text);
        line-height: 1.3;
        white-space: pre-line;
      }
      .chat-poll-question vereint-icon {
        flex: none;
        align-self: flex-start;
        margin-top: 0.1rem;
        color: var(--color-brand);
      }
      .chat-poll-mode,
      .chat-poll-foot,
      .chat-poll-voters {
        margin: 0;
        color: var(--color-text-muted);
        font-size: 0.75rem;
        line-height: 1.35;
      }
      .chat-poll-mode {
        margin-top: -0.25rem;
      }
      .chat-poll-foot {
        display: flex;
        flex-wrap: wrap;
        gap: 0.3rem;
      }
      .chat-poll-state {
        font-weight: 700;
      }
      .chat-poll-options {
        list-style: none;
        margin: 0;
        padding: 0;
        display: grid;
        gap: 0.4rem;
      }
      .chat-poll-options li {
        display: grid;
        gap: 0.2rem;
      }
      .chat-poll-option {
        position: relative;
        display: flex;
        align-items: center;
        gap: 0.5rem;
        width: 100%;
        min-height: 2.5rem;
        padding: 0.4rem 0.65rem;
        border: 1px solid var(--color-border);
        border-radius: var(--radius-sm);
        background-color: var(--color-surface);
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
        overflow: hidden;
      }
      .chat-poll-option:disabled {
        cursor: default;
      }
      .chat-poll-option.is-chosen {
        border-color: var(--color-brand);
      }
      .chat-poll-bar {
        position: absolute;
        inset: 0 auto 0 0;
        background-color: color-mix(in srgb, var(--color-brand) 18%, transparent);
        transition: width 0.25s ease;
      }
      .chat-poll-check,
      .chat-poll-label,
      .chat-poll-count {
        position: relative;
      }
      .chat-poll-check {
        flex: none;
        display: grid;
        place-items: center;
        width: 1.1rem;
        height: 1.1rem;
        border: 2px solid var(--color-border-strong, var(--color-border));
        border-radius: 0.25rem;
        font-size: 0.75rem;
      }
      .chat-poll-check.is-round {
        border-radius: 50%;
      }
      .is-chosen .chat-poll-check {
        border-color: var(--color-brand);
        background-color: var(--color-brand);
        color: var(--color-on-brand, #1a1206);
      }
      .chat-poll-label {
        flex: 1;
        min-width: 0;
        line-height: 1.3;
        overflow-wrap: anywhere;
      }
      .chat-poll-count {
        flex: none;
        font-weight: 700;
        font-size: 0.85rem;
      }
      .chat-poll-voters {
        padding: 0 0.65rem;
      }
      .chat-poll-link {
        justify-self: start;
        border: 0;
        background: none;
        padding: 0;
        min-height: 1.75rem;
        color: var(--color-primary, var(--color-brand));
        font: inherit;
        font-size: 0.8rem;
        font-weight: 600;
        cursor: pointer;
      }
      .chat-poll-confirm {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.6rem;
        font-size: 0.8rem;
      }
    `,
  ],
})
export class ChatPollComponent {
  @Input({ required: true }) poll!: ChatPoll;
  /** Die Frage (Text der Nachricht). */
  @Input({ required: true }) question = '';
  /** Ob man im Chat noch schreiben und damit abstimmen darf. */
  @Input() canVote = true;
  /** Eine Stimme ist gerade unterwegs. */
  @Input() busy = false;

  /** Gewünschte eigene Auswahl (Positionen); leer nimmt die Stimme zurück. */
  @Output() readonly vote = new EventEmitter<number[]>();
  @Output() readonly closePoll = new EventEmitter<void>();

  protected readonly showVoters = signal(false);
  protected readonly confirmClose = signal(false);
  protected readonly formatShortDateTime = formatShortDateTime;

  /** Anteil der Personen, die diese Antwort gewählt haben, in Prozent. */
  protected share(option: ChatPollOption): number {
    return this.poll.voters > 0 ? Math.round((option.votes / this.poll.voters) * 100) : 0;
  }

  protected choose(option: ChatPollOption): void {
    this.vote.emit(nextChoice(this.poll, option.index));
  }
}

/** Neue eigene Auswahl nach dem Antippen von Antwort [index]. */
export function nextChoice(poll: ChatPoll, index: number): number[] {
  const mine = poll.options.filter((option) => option.votedByMe).map((option) => option.index);
  if (!poll.multipleChoice) return mine.includes(index) ? [] : [index];
  return mine.includes(index) ? mine.filter((value) => value !== index) : [...mine, index].sort((a, b) => a - b);
}
