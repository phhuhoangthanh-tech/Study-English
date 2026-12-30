import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { CheckCircle2, Clock, Circle, AlertTriangle } from 'lucide-react';
import type { LessonTopic } from '@shared/types';

export function Card({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`es-card ${className}`}>{children}</div>;
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'done';

export function Button({
  variant = 'primary',
  className = '',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  const base =
    'inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[15px] font-semibold transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50';
  const variants: Record<ButtonVariant, string> = {
    primary: 'bg-[#6445DC] text-white hover:bg-[#5335C8] shadow-sm',
    secondary: 'bg-[#EFEBFD] text-[#4B2FC2] hover:bg-[#E4DDFB] border border-[#DDD4FB]',
    ghost: 'bg-white text-[#20233E] hover:bg-[#F3F4FA] border border-[#E5E7F2]',
    danger: 'bg-[#FDECEF] text-[#B31934] hover:bg-[#FAD6DC] border border-[#F6C0C9]',
    done: 'bg-[#0D9488] text-white hover:bg-[#0B7E74]',
  };
  return (
    <button className={`${base} ${variants[variant]} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function StatusPill({
  status,
  label,
}: {
  status: 'done' | 'due' | 'todo' | 'warning';
  label: string;
}) {
  const styles = {
    done: 'bg-[#E6F7F5] text-[#0B6F67] border-[#B8EAE4]',
    due: 'bg-[#FFF4E5] text-[#9A4700] border-[#F9D6A4]',
    todo: 'bg-[#F3F4FA] text-[#555B7A] border-[#E5E7F2]',
    warning: 'bg-[#FDECEF] text-[#B31934] border-[#F6C0C9]',
  };
  const Icon =
    status === 'done'
      ? CheckCircle2
      : status === 'due'
        ? Clock
        : status === 'warning'
          ? AlertTriangle
          : Circle;
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[13px] font-medium ${styles[status]}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function TopicBadge({ topic }: { topic: LessonTopic }) {
  const map: Record<LessonTopic, { label: string; cls: string }> = {
    AI: { label: 'AI / Data', cls: 'bg-[#EFEBFD] text-[#4B2FC2]' },
    EU: { label: 'Du học EU', cls: 'bg-[#E8F2FF] text-[#1D54A3]' },
    Academic: { label: 'Học thuật', cls: 'bg-[#E6F7F5] text-[#0B6F67]' },
    Daily: { label: 'Đời sống', cls: 'bg-[#FFF4E5] text-[#9A4700]' },
  };
  const item = map[topic] ?? { label: topic, cls: 'bg-[#F3F4FA] text-[#555B7A]' };
  return (
    <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[12px] font-semibold ${item.cls}`}>
      {item.label}
    </span>
  );
}

export function formatTimeSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}
