import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { ChatPoll } from '../api/api.types';
import { ChatPollComponent, nextChoice } from './chat-poll.component';
import { ChatPollDialogComponent, type ChatPollDraft } from './chat-poll-dialog.component';

function poll(partial: Partial<ChatPoll> = {}): ChatPoll {
  return {
    options: [
      { index: 0, label: 'Samstag', votes: 2, votedByMe: true, voterNames: ['Anna', 'Ben'] },
      { index: 1, label: 'Sonntag', votes: 1, votedByMe: false, voterNames: ['Carla'] },
    ],
    multipleChoice: false,
    anonymous: false,
    closesAt: null,
    closed: false,
    voters: 3,
    canClose: true,
    ...partial,
  };
}

describe('nextChoice', () => {
  it('switches or withdraws the single answer', () => {
    expect(nextChoice(poll(), 1)).toEqual([1]);
    expect(nextChoice(poll(), 0)).toEqual([]);
  });

  it('toggles single answers in multiple choice polls', () => {
    const multiple = poll({ multipleChoice: true });
    expect(nextChoice(multiple, 1)).toEqual([0, 1]);
    expect(nextChoice(multiple, 0)).toEqual([]);
  });
});

describe('ChatPollComponent', () => {
  const render = (value: ChatPoll, canVote = true) => {
    const fixture = TestBed.createComponent(ChatPollComponent);
    fixture.componentRef.setInput('poll', value);
    fixture.componentRef.setInput('question', 'Wann grillen wir?');
    fixture.componentRef.setInput('canVote', canVote);
    fixture.detectChanges();
    return fixture;
  };

  it('shows question, counts and bars and emits the new choice', () => {
    const fixture = render(poll());
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Wann grillen wir?');
    const options = el.querySelectorAll<HTMLButtonElement>('[data-testid="chat-poll-option"]');
    expect(options.length).toBe(2);
    expect(options[0].getAttribute('aria-pressed')).toBe('true');
    expect((options[0].querySelector('.chat-poll-bar') as HTMLElement).style.width).toBe('67%');
    let emitted: number[] | null = null;
    fixture.componentInstance.vote.subscribe((value) => (emitted = value));
    options[1].click();
    expect(emitted).toEqual([1]);
  });

  it('shows names only on request and never for anonymous polls', () => {
    const fixture = render(poll());
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).not.toContain('Carla');
    (el.querySelector('.chat-poll-link') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.textContent).toContain('Anna, Ben');

    const anonymous = render(poll({ anonymous: true, options: poll().options.map((o) => ({ ...o, voterNames: [] })) }));
    expect((anonymous.nativeElement as HTMLElement).textContent).not.toContain('Anna');
  });

  it('disables voting when closed and asks before ending', () => {
    const closed = render(poll({ closed: true, canClose: false }));
    const buttons = (closed.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('[data-testid="chat-poll-option"]');
    expect([...buttons].every((button) => button.disabled)).toBe(true);
    expect((closed.nativeElement as HTMLElement).querySelector('[data-testid="chat-poll-close"]')).toBeNull();

    const open = render(poll());
    const el = open.nativeElement as HTMLElement;
    let ended = false;
    open.componentInstance.closePoll.subscribe(() => (ended = true));
    (el.querySelector('[data-testid="chat-poll-close"]') as HTMLButtonElement).click();
    open.detectChanges();
    expect(ended).toBe(false);
    const confirm = [...el.querySelectorAll<HTMLButtonElement>('.chat-poll-confirm button')][0];
    confirm.click();
    expect(ended).toBe(true);
  });
});

describe('ChatPollDialogComponent', () => {
  it('needs a question and two different answers before it sends', () => {
    const fixture = TestBed.createComponent(ChatPollDialogComponent);
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    const el = document.body.contains(fixture.nativeElement) ? fixture.nativeElement : (fixture.nativeElement as HTMLElement);
    const submit = () => (el.querySelector('[data-testid="chat-poll-submit"]') as HTMLButtonElement);
    const type = (selector: string, value: string) => {
      const input = el.querySelector(selector) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    let sent: ChatPollDraft | null = null;
    fixture.componentInstance.submitted.subscribe((draft) => (sent = draft));

    expect(submit().disabled).toBe(true);
    type('input[name="poll-question"]', 'Wann grillen wir?');
    type('input[name="poll-option-0"]', 'Samstag');
    type('input[name="poll-option-1"]', 'samstag');
    expect(submit().disabled).toBe(true);
    expect(el.textContent).toContain('nur einmal');
    type('input[name="poll-option-1"]', 'Sonntag');
    (el.querySelector('[data-testid="chat-poll-add-option"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelectorAll('.poll-option-input').length).toBe(3);
    (el.querySelector('input[name="poll-multiple"]') as HTMLInputElement).click();
    fixture.detectChanges();
    submit().click();
    expect(sent).toEqual({
      question: 'Wann grillen wir?',
      poll: { options: ['Samstag', 'Sonntag'], multipleChoice: true, anonymous: false, closesAt: null },
    });
  });
});
