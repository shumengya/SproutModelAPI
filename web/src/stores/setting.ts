import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type Locale = 'zh_hans' | 'zh_hant' | 'en';

// intlLocale 把界面语言换成 Intl 认得的语言标签, 供月份, 星期与相对时间的本地化。
export const intlLocale = (locale: Locale) => ({ zh_hans: 'zh-CN', zh_hant: 'zh-TW', en: 'en' })[locale];

interface SettingState {
    locale: Locale;
    setLocale: (locale: Locale) => void;
}

export const useSettingStore = create<SettingState>()(
    persist(
        (set) => ({
            locale: 'zh_hans',
            setLocale: (locale) => set({ locale }),
        }),
        {
            name: 'octopus-settings',
        }
    )
);

