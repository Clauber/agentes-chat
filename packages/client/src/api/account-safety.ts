import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "./context";
import { keys } from "./keys";

/** Two-step sign-in (ADR 0352) and signing out other devices (ADR 0353): only their own screens load this. */

/** Ends every session of mine but this one; its caller says how it went. */
export function useSignOutOthers() {
  const api = useApi();
  return useMutation({ mutationFn: () => api.account.signOutOthers(), meta: { silent: true } });
}

export const useTwoStep = (enabled = true) => {
  const api = useApi();
  return useQuery({ queryKey: keys.twoStep, queryFn: () => api.account.twoStep(), enabled });
};

/** "Keep it on": two-step sign-in about to go off by itself stays (`Me.user.twoStepOffAt`). */
export function useKeepTwoStep() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.account.keepTwoStep(),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.me }),
  });
}

/** Whether the workspace asks everybody for two-step sign-in, for its owners. */
export const useTwoStepPolicy = (orgId: string, enabled: boolean) => {
  const api = useApi();
  return useQuery({ queryKey: keys.twoStepPolicy(orgId), queryFn: () => api.account.twoStepPolicy(orgId), enabled });
};

export function useRequireTwoStep(orgId: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (required: boolean) => api.account.requireTwoStep(orgId, required),
    onSuccess: (policy) => {
      qc.setQueryData(keys.twoStepPolicy(orgId), policy);
      void qc.invalidateQueries({ queryKey: keys.me, exact: true });
    },
  });
}
