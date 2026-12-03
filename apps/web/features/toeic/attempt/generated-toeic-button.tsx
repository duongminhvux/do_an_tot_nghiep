"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { ClipboardList } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { toeicAttemptService, type GeneratedToeicVariant } from "@/services/toeic-attempt.service";

export function GeneratedToeicButton({ locale }: { locale: string }) {
  const { t } = useTranslation("toeic");
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: toeicAttemptService.createGenerated,
    onSuccess: (attempt) => {
      void queryClient.invalidateQueries({ queryKey: ["toeic-attempts"] });
      void queryClient.invalidateQueries({ queryKey: ["toeic-stats"] });
      router.push(`/${locale}/toeic/attempts/${attempt._id}`);
      setOpen(false);
    },
  });
  const insufficient = isAxiosError(create.error) && create.error.response?.data?.error === "TOEIC_POOL_INSUFFICIENT";

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (create.isPending) return;
      if (next) create.reset();
      setOpen(next);
    }}>
      <DialogTrigger asChild>
        <Button type="button"><ClipboardList aria-hidden="true" />{t("generated.button")}</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("generated.button")}</DialogTitle>
          <DialogDescription>{t("generated.description")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {(["MOCK", "FULL"] as const).map((variant: GeneratedToeicVariant) => (
            <Button key={variant} type="button" variant="outline" disabled={create.isPending}
              className="h-auto flex-col items-start p-4" onClick={() => create.mutate(variant)}>
              {t(`generated.${variant.toLowerCase()}`)}
              <span className="text-xs font-normal text-slate-600">
                {t(`generated.${variant.toLowerCase()}_details`)}
              </span>
            </Button>
          ))}
        </div>
        {create.isPending && <p role="status" className="text-sm text-slate-600">{t("generated.creating")}</p>}
        {create.isError && <p role="alert" className="text-sm text-red-700">
          {t(insufficient ? "generated.insufficient" : "generated.error")}
        </p>}
      </DialogContent>
    </Dialog>
  );
}
