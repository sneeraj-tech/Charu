import React, { useState } from 'react';
import { ArrowLeft, Check } from 'lucide-react';
import type { LanguageCode } from '../shared/catalog';

interface LanguageScreenProps {
  language: LanguageCode;
  onChangeLanguage: (lang: LanguageCode) => Promise<void>;
  onBack: () => void;
}

const OPTIONS: {
  code: LanguageCode;
  title: string;
  subtitle: string;
  note: string;
  sampleSpeaker: string;
  sampleLine: string;
  sampleFriend: string;
  sampleFriendLine: string;
}[] = [
  {
    code: 'hi',
    title: 'हिंदी',
    subtitle: 'Roman Hindi (Hinglish)',
    note: 'Written strictly in English letters with natural everyday English words. No Devanagari script.',
    sampleSpeaker: 'Charu',
    sampleLine: 'Seriously? Poori library mein teen khaali aisles hain aur tumhein seedha mujhse hi takrana tha.',
    sampleFriend: 'Aadhya',
    sampleFriendLine: 'Wah, kya timing hai. Paanch bajne se pehle hi iska mood kharab kar diya.',
  },
  {
    code: 'en',
    title: 'English',
    subtitle: 'Natural conversational English',
    note: 'Expressive, modern dialogue tailored to an Indian college campus setting.',
    sampleSpeaker: 'Charu',
    sampleLine: 'Seriously? Three entire empty aisles in this library and you had to walk right into me.',
    sampleFriend: 'Aadhya',
    sampleFriendLine: 'Incredible timing. You managed to ruin her mood before five o’clock.',
  },
];

export const LanguageScreen: React.FC<LanguageScreenProps> = ({
  language,
  onChangeLanguage,
  onBack,
}) => {
  const [saving, setSaving] = useState<LanguageCode | null>(null);
  const [savedNotice, setSavedNotice] = useState('');

  const handleSelect = async (code: LanguageCode) => {
    setSaving(code);
    setSavedNotice('');
    try {
      await onChangeLanguage(code);
      setSavedNotice(
        code === 'hi'
          ? 'Story language updated to Roman Hindi.'
          : 'Story language updated to English.',
      );
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-8 pb-6 animate-fade-up">
      <div className="space-y-3">
        <button
          type="button"
          onClick={onBack}
          className="glass-btn min-h-[40px] px-3.5 rounded-xl inline-flex items-center gap-1.5 text-xs font-medium text-[#E2D9F3]"
        >
          <ArrowLeft className="w-4 h-4" />
          Back
        </button>
        <h1 className="font-display text-4xl sm:text-5xl font-semibold text-[#F6F3FC]">
          Story Language
        </h1>
        <p className="text-sm text-[#B6ABC9]">
          Choose how Charu and her friends speak to you. You can switch anytime inside a chat.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5" role="radiogroup" aria-label="Story language">
        {OPTIONS.map((opt) => {
          const selected = language === opt.code;
          const isBusy = saving === opt.code;
          return (
            <button
              key={opt.code}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={saving !== null}
              onClick={() => void handleSelect(opt.code)}
              className={`glass-card text-left rounded-3xl p-6 flex flex-col justify-between gap-6 ${
                selected
                  ? 'border-[#C084FC]/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_12px_36px_rgba(147,51,234,0.28)]'
                  : ''
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="font-display text-3xl font-semibold text-[#F6F3FC]">
                      {opt.title}
                    </h2>
                    <p className="text-xs text-[#C084FC] mt-0.5">{opt.subtitle}</p>
                  </div>
                  <span
                    className={`w-6 h-6 rounded-full flex items-center justify-center border shrink-0 mt-1 ${
                      selected
                        ? 'bg-[#9333EA] border-[#9333EA] text-white'
                        : 'border-white/25'
                    }`}
                  >
                    {selected && <Check className="w-3.5 h-3.5" />}
                  </span>
                </div>
                <p className="text-xs text-[#B6ABC9] leading-relaxed">{opt.note}</p>
              </div>

              <div className="space-y-3 pt-4 border-t border-white/[0.08]">
                <p className="text-[11px] font-medium text-[#8C80A4]">
                  {isBusy ? 'Saving preference...' : 'Dialogue preview'}
                </p>
                <div className="space-y-2 text-xs leading-relaxed">
                  <p className="text-[#F6F3FC]">
                    <span className="font-semibold text-[#D8B4FE]">{opt.sampleSpeaker}:</span>{' '}
                    “{opt.sampleLine}”
                  </p>
                  <p className="text-[#D6CCE8]">
                    <span className="font-semibold text-[#F472B6]">{opt.sampleFriend}:</span>{' '}
                    “{opt.sampleFriendLine}”
                  </p>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {savedNotice && (
        <p role="status" className="text-sm text-[#D8B4FE]">
          {savedNotice}
        </p>
      )}
    </div>
  );
};
