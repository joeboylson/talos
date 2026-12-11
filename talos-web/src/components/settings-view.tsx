import { useState } from "react";
import type { Settings } from "talos-shared";
import { fetchSettings, saveSettings } from "@/api";
import { PageBody } from "@/components/row-list";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useRetriedLoad } from "@/hooks/use-retried-load";

export const SettingsView = () => {
  const [settings, setSettings] = useState<Settings | null>(null);

  useRetriedLoad(fetchSettings, setSettings);

  const changeAllowNewPeople = async (allowNewPeople: boolean) => {
    setSettings(await saveSettings({ allowNewPeople }));
  };

  return (
    <PageBody>
      {/* The whole row is its label, so any of it can be tapped. */}
      <Label htmlFor="allow-new-people" className="flex min-h-(--slag-space-7) cursor-pointer items-center justify-between gap-(--slag-space-5) border-y text-base font-medium">
        Let new people sign up
        <Switch
          id="allow-new-people"
          checked={settings?.allowNewPeople ?? false}
          disabled={!settings}
          onCheckedChange={changeAllowNewPeople}
        />
      </Label>
    </PageBody>
  );
};
