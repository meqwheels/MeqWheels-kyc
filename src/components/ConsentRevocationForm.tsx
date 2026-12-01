'use client';

import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, ShieldOff } from 'lucide-react';

export function ConsentRevocationForm() {
  const [bookingId, setBookingId] = useState('');
  const [phoneNo, setPhoneNo] = useState('');
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [result, setResult] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResult(null);

    if (!bookingId.trim() || phoneNo.replace(/\D/g, '').length !== 10) {
      setResult({
        type: 'error',
        message: 'Please enter a valid Booking ID (e.g. MEQ-2026-10001) and 10-digit registered mobile number.',
      });
      return;
    }

    try {
      setIsSubmitting(true);
      const res = await fetch('/api/kyc/revoke-consent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingId: bookingId.trim().toUpperCase(),
          phoneNo: phoneNo.replace(/\D/g, ''),
          reason: reason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not revoke consent.');
      }

      setResult({
        type: 'success',
        message: data.message || 'Consent withdrawn and KYC credentials cleared.',
      });
      setBookingId('');
      setPhoneNo('');
      setReason('');
    } catch (err: any) {
      setResult({
        type: 'error',
        message: err?.message || 'Failed to submit consent revocation request.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="p-4 rounded-xl bg-[#2C2C2E]/40 border border-white/[0.06] space-y-3"
    >
      <div className="flex items-center gap-2 text-white font-semibold text-xs sm:text-sm">
        <ShieldOff className="w-4 h-4 text-[#FF9500]" />
        <span>Self-Service Consent Withdrawal &amp; Credential Erasure</span>
      </div>
      <p className="text-[11px] text-[#8E8E93] leading-relaxed">
        Verify your Booking ID and registered mobile number to immediately withdraw DigiLocker KYC consent and erase stored verification details.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <input
          type="text"
          value={bookingId}
          onChange={(e) => setBookingId(e.target.value.toUpperCase())}
          placeholder="Booking ID (e.g. MEQ-2026-10001)"
          className="w-full bg-[#1C1C1E] border border-white/[0.08] focus:border-[#FF9500] rounded-xl px-3.5 py-2.5 text-xs font-mono text-white placeholder:text-[#636366]"
          required
        />
        <input
          type="tel"
          maxLength={10}
          value={phoneNo}
          onChange={(e) => setPhoneNo(e.target.value.replace(/\D/g, '').slice(0, 10))}
          placeholder="10-digit Registered Mobile"
          className="w-full bg-[#1C1C1E] border border-white/[0.08] focus:border-[#FF9500] rounded-xl px-3.5 py-2.5 text-xs font-mono text-white placeholder:text-[#636366]"
          required
        />
      </div>

      <input
        type="text"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Reason (optional)"
        className="w-full bg-[#1C1C1E] border border-white/[0.08] focus:border-[#FF9500] rounded-xl px-3.5 py-2.5 text-xs text-white placeholder:text-[#636366]"
      />

      {result && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
            result.type === 'success'
              ? 'bg-[#34C759]/10 border-[#34C759]/30 text-[#34C759]'
              : 'bg-[#FF453A]/10 border-[#FF453A]/30 text-[#FF453A]'
          }`}
        >
          {result.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{result.message}</span>
        </div>
      )}

      <button
        type="submit"
        disabled={isSubmitting}
        className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#FF9500] hover:bg-[#FF9F0A] text-black font-semibold text-xs transition-colors cursor-pointer disabled:opacity-50"
      >
        {isSubmitting ? (
          <>
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Processing Revocation...</span>
          </>
        ) : (
          <span>Withdraw Consent &amp; Clear KYC</span>
        )}
      </button>
    </form>
  );
}
