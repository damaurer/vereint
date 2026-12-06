import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, computed, signal } from '@angular/core';
import type { NewChatPoll } from '../api/api.types';
import { TranslatePipe } from '../i18n';
import { ModalComponent } from '../ui/modal.component';
import { IconComponent } from '../ui/icon.component';

/** Grenzen wie im Backend (`ChatPolls`). */
export const POLL_LIMITS = {
  minOptions: 2,
  maxOptions: 12,
  questionLength: 300,
  optionLength: 100,
} as const;

/** Ergebnis des Dialogs: Frage (Text der Nachricht) und Umfrage. */
export interface ChatPollDraft {
  question: string;
  poll: NewChatPoll;
}

/**
 * „Umfrage erstellen“: Frage, zwei bis zwölf Antworten, Mehrfachauswahl,
 * anonym und ein optionales Ende. Die aufrufende Komponente sendet und meldet
 * über [busy] und [error] zurück.
 */
@Component({
  selector: 'app-chat-poll-dialog',
  imports: [ModalComponent, TranslatePipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <vereint-modal [open]="open" [title]="'chat.poll.createTitle' | t" [dismissible]="!busy" (closed)="closed.emit()">
      <form class="poll-form" data-testid="chat-poll-dialog" (submit)="$event.preventDefault(); submit()">
        <label class="member-field">
          <span>{{ 'chat.poll.question' | t }}</span>
          <input
            name="poll-question"
            autocomplete="off"
            [attr.maxlength]="limits.questionLength"
            [placeholder]="'chat.poll.questionPlaceholder' | t"
            [value]="question()"
            (input)="question.set($any($event.target).value)"
          />
        </label>
        <fieldset class="poll-options">
          <legend>{{ 'chat.poll.options' | t }}</legend>
          @for (option of options(); track $index; let i = $index) {
            <div class="poll-option-row">
              <input
                class="poll-option-input"
                [attr.name]="'poll-option-' + i"
                autocomplete="off"
                [attr.maxlength]="limits.optionLength"
                [attr.aria-label]="'chat.poll.optionNumber' | t: { number: i + 1 }"
                [placeholder]="'chat.poll.optionNumber' | t: { number: i + 1 }"
                [value]="option"
                (input)="setOption(i, $any($event.target).value)"
              />
              @if (options().length > limits.minOptions) {
                <button
                  type="button"
                  class="poll-option-remove"
                  [attr.aria-label]="'chat.poll.removeOption' | t: { number: i + 1 }"
                  (click)="removeOption(i)"
                >
                  <vereint-icon name="close" />
                </button>
              }
            </div>
          }
          @if (options().length < limits.maxOptions) {
            <button type="button" class="poll-add" data-testid="chat-poll-add-option" (click)="addOption()">
              <vereint-icon name="plus" /> {{ 'chat.poll.addOption' | t }}
            </button>
          }
        </fieldset>
        <label class="poll-check">
          <input type="checkbox" name="poll-multiple" [checked]="multipleChoice()" (change)="multipleChoice.set(!multipleChoice())" />
          <span>{{ 'chat.poll.allowMultiple' | t }}</span>
        </label>
        <label class="poll-check">
          <input type="checkbox" name="poll-anonymous" [checked]="anonymous()" (change)="anonymous.set(!anonymous())" />
          <span>{{ 'chat.poll.makeAnonymous' | t }}</span>
        </label>
        <p class="member-hint poll-hint">{{ 'chat.poll.anonymousHint' | t }}</p>
        <label class="member-field">
          <span>{{ 'chat.poll.endsAt' | t }}</span>
          <input
            type="datetime-local"
            name="poll-ends"
            [min]="minEnd"
            [value]="endsAt()"
            (input)="endsAt.set($any($event.target).value)"
          />
        </label>
        <p class="member-hint poll-hint">{{ 'chat.poll.endsAtHint' | t }}</p>
        @if (problem(); as key) {
          <p class="member-hint member-hint-error" role="alert">{{ key | t: { min: limits.minOptions, max: limits.maxOptions } }}</p>
        } @else if (error) {
          <p class="member-hint member-hint-error" role="alert">{{ error }}</p>
        }
        <div class="poll-actions">
          <button type="button" class="member-button member-button-ghost" [disabled]="busy" (click)="closed.emit()">
            {{ 'common.cancel' | t }}
          </button>
          <button type="submit" class="member-button" data-testid="chat-poll-submit" [disabled]="busy || !valid()">
            {{ (busy ? 'chat.poll.sending' : 'chat.poll.send') | t }}
          </button>
        </div>
      </form>
    </vereint-modal>
  `,
  styles: [
    `
      .poll-form {
        display: grid;
        gap: var(--space-3);
      }
      .poll-options {
        display: grid;
        gap: var(--space-2);
        border: 0;
        margin: 0;
        padding: 0;
      }
      .poll-options legend {
        margin-bottom: var(--space-2);
        color: var(--color-text-muted);
        font-size: 0.85rem;
        font-weight: 600;
      }
      .poll-option-row {
        display: flex;
        gap: var(--space-2);
        align-items: center;
      }
      .poll-option-input {
        flex: 1;
        min-width: 0;
        padding: 0.65rem 0.75rem;
        border-radius: 0.5rem;
        border: 1px solid var(--color-border);
        background-color: var(--color-surface-raised);
        color: var(--color-text);
        font: inherit;
      }
      .poll-option-remove,
      .poll-add {
        display: inline-flex;
        align-items: center;
        gap: 0.35rem;
        border: 0;
        background: none;
        color: var(--color-text-muted);
        font: inherit;
        cursor: pointer;
        min-height: 2.5rem;
      }
      .poll-option-remove {
        justify-content: center;
        min-width: 2.5rem;
      }
      .poll-add {
        justify-self: start;
        color: var(--color-primary, var(--color-brand));
        font-weight: 600;
      }
      .poll-check {
        display: flex;
        gap: var(--space-2);
        align-items: center;
      }
      .poll-hint {
        margin: calc(-1 * var(--space-2)) 0 0;
      }
      .poll-actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: var(--space-2);
      }
    `,
  ],
})
export class ChatPollDialogComponent implements OnChanges {
  @Input() open = false;
  @Input() busy = false;
  @Input() error: string | null = null;

  @Output() readonly submitted = new EventEmitter<ChatPollDraft>();
  @Output() readonly closed = new EventEmitter<void>();

  protected readonly limits = POLL_LIMITS;
  protected readonly question = signal('');
  protected readonly options = signal<string[]>(['', '']);
  protected readonly multipleChoice = signal(false);
  protected readonly anonymous = signal(false);
  /** Wert des `datetime-local`-Felds (Ortszeit); leer = kein Ende. */
  protected readonly endsAt = signal('');
  protected minEnd = localInputValue(new Date());

  /** Ausgefüllte Antworten ohne Leerzeichen am Rand. */
  private readonly filled = computed(() => this.options().map((option) => option.trim()).filter(Boolean));

  /** Was der Umfrage noch fehlt (i18n-Schlüssel), sobald man angefangen hat. */
  protected readonly problem = computed<string | null>(() => {
    const filled = this.filled();
    const lower = filled.map((option) => option.toLowerCase());
    if (new Set(lower).size !== lower.length) return 'chat.poll.duplicateOption';
    const end = this.endsAt();
    if (end && new Date(end).getTime() <= Date.now()) return 'chat.poll.endInPast';
    return null;
  });

  protected readonly valid = computed(
    () => this.question().trim().length > 0 && this.filled().length >= POLL_LIMITS.minOptions && this.problem() === null,
  );

  ngOnChanges(): void {
    if (this.open) {
      this.minEnd = localInputValue(new Date());
      return;
    }
    this.question.set('');
    this.options.set(['', '']);
    this.multipleChoice.set(false);
    this.anonymous.set(false);
    this.endsAt.set('');
  }

  protected setOption(index: number, value: string): void {
    this.options.update((list) => list.map((option, i) => (i === index ? value : option)));
  }

  protected addOption(): void {
    this.options.update((list) => (list.length < POLL_LIMITS.maxOptions ? [...list, ''] : list));
  }

  protected removeOption(index: number): void {
    this.options.update((list) => (list.length > POLL_LIMITS.minOptions ? list.filter((_, i) => i !== index) : list));
  }

  protected submit(): void {
    if (!this.valid() || this.busy) return;
    const end = this.endsAt();
    this.submitted.emit({
      question: this.question().trim(),
      poll: {
        options: this.filled(),
        multipleChoice: this.multipleChoice(),
        anonymous: this.anonymous(),
        closesAt: end ? new Date(end).toISOString() : null,
      },
    });
  }
}

/** `YYYY-MM-DDTHH:mm` in Ortszeit für `datetime-local`. */
function localInputValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
