import { countCompletedSteps, getCompletionPercent } from '@shared/bitmask';

export function ProgressRing({
  mask,
  size = 112,
  strokeWidth = 10,
}: {
  mask: number;
  size?: number;
  strokeWidth?: number;
}) {
  const completed = countCompletedSteps(mask);
  const percent = getCompletionPercent(mask);
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (percent / 100) * circumference;
  const isComplete = completed === 4;

  return (
    <div
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      role="progressbar"
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`Tiến độ hôm nay: ${percent}%, hoàn thành ${completed} trên 4 bước`}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#ECEEF8"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={isComplete ? '#0D9488' : '#6445DC'}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 280ms ease-out' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center leading-tight">
        <span className="text-[22px] font-bold tracking-tight text-[#20233E]">{percent}%</span>
        <span className="text-[12px] font-medium text-[#555B7A]">{completed}/4 bước</span>
      </div>
    </div>
  );
}
