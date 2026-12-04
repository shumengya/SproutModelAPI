import { useId } from 'react';

// Logo 渲染萌芽标识: 绿色渐变圆角底上一株双叶嫩芽, 根部是一条带三个节点的中转线, 寓意请求经网关分发。
// 图形与 public/logo.svg 一致; 渐变 id 按实例生成, 页面上同时有多份标识 (侧边栏, 分享图舞台) 时互不串用。
export default function Logo({ size = 48 }: { size?: number | string }) {
    const id = useId().replace(/[^a-zA-Z0-9]/g, '');
    const bg = `sprout-bg-${id}`;
    const leaf = `sprout-leaf-${id}`;

    return (
        <svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" width={size} height={size} className="shrink-0" aria-hidden="true">
            <defs>
                <linearGradient id={bg} x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
                    <stop offset="0" stopColor="#8FD18A" />
                    <stop offset="0.55" stopColor="#4FA265" />
                    <stop offset="1" stopColor="#2C6E4A" />
                </linearGradient>
                <linearGradient id={leaf} x1="20" y1="12" x2="44" y2="40" gradientUnits="userSpaceOnUse">
                    <stop offset="0" stopColor="#FFFFFF" />
                    <stop offset="1" stopColor="#E6F6DF" />
                </linearGradient>
            </defs>
            <rect width="64" height="64" rx="16" fill={`url(#${bg})`} />
            <path d="M0 16C0 7.2 7.2 0 16 0h32c8.8 0 16 7.2 16 16v6C48 14 22 14 0 30z" fill="#FFFFFF" opacity="0.12" />
            <path d="M16.5 47.5h8M39.5 47.5h8" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" opacity="0.55" />
            <circle cx="12.5" cy="47.5" r="2.6" fill="#FFFFFF" opacity="0.55" />
            <circle cx="51.5" cy="47.5" r="2.6" fill="#FFFFFF" opacity="0.55" />
            <path d="M32 47V32.5" stroke="#FFFFFF" strokeWidth="3.6" strokeLinecap="round" />
            <path d="M31.4 34.2C22.6 35.4 15.8 30.2 15 20.6C24 19.6 30.6 24.6 31.4 34.2Z" fill={`url(#${leaf})`} opacity="0.9" />
            <path d="M32.6 31.4C32.4 20.4 39.6 12.6 50.4 12.2C51.4 23.4 44.2 31 32.6 31.4Z" fill={`url(#${leaf})`} />
            <path d="M34.6 29.4C38.4 24.8 42.4 20.6 46.4 17.4" stroke="#4FA265" strokeWidth="1.6" strokeLinecap="round" opacity="0.45" />
            <circle cx="32" cy="47.5" r="5" fill="#FFFFFF" />
            <circle cx="32" cy="47.5" r="2.2" fill="#3F8E5A" />
        </svg>
    );
}
