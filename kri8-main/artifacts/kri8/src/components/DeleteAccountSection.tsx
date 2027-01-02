import { useState } from "react";
import { useDeleteMe } from "@workspace/api-client-react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DELETE_CONFIRMATION, accountDeletionErrorMessage, isAccountAlreadyDeleted } from "@/lib/accountDeletion";
import { useAppUser } from "@/lib/AppUserContext";
import { queryClient } from "@/lib/queryClient";

export function DeleteAccountSection() {
  const { signOut } = useAppUser();
  const deleteMe = useDeleteMe();
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);

  const handleOpenChange = (next: boolean) => {
    if (isDeleting) return;
    setOpen(next);
    setConfirmation("");
    setError("");
  };

  const handleDelete = async (event: React.FormEvent) => {
    event.preventDefault();
    if (confirmation !== DELETE_CONFIRMATION || isDeleting) return;
    setIsDeleting(true);
    setError("");
    try {
      await deleteMe.mutateAsync({ data: { confirmation: DELETE_CONFIRMATION } });
    } catch (err) {
      if (!isAccountAlreadyDeleted(err)) {
        setError(accountDeletionErrorMessage(err));
        setIsDeleting(false);
        return;
      }
    }

    queryClient.clear();
    const home = import.meta.env.BASE_URL;
    try {
      await signOut({ redirectUrl: home.replace(/\/$/, "") || "/" });
    } catch {
      // The session is already gone on the server; reloading clears it here.
      window.location.assign(home);
    }
  };

  return (
    <section className="rounded-xl p-6 glass-panel">
      <h2 className="font-semibold mb-1">Delete account</h2>
      <p className="text-sm text-muted-foreground mb-5">
        Permanently delete your profile, ideas, friends and messages. This cannot be undone.
      </p>
      <AlertDialog open={open} onOpenChange={handleOpenChange}>
        <AlertDialogTrigger asChild>
          <Button type="button" variant="destructive" size="sm">Delete account</Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <form onSubmit={handleDelete} className="grid gap-4">
            <AlertDialogHeader>
              <AlertDialogTitle>Delete your account?</AlertDialogTitle>
              <AlertDialogDescription>
                Your profile, ideas, branches, notes and friends will be deleted. Messages you sent or
                received will also disappear for the other person. This cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="delete-confirmation">Type {DELETE_CONFIRMATION} to confirm</Label>
              <Input
                id="delete-confirmation"
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                disabled={isDeleting}
                aria-describedby={error ? "delete-error" : undefined}
              />
              {error && <p id="delete-error" role="alert" className="text-sm text-destructive">{error}</p>}
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel type="button" disabled={isDeleting}>Cancel</AlertDialogCancel>
              <Button type="submit" variant="destructive" disabled={confirmation !== DELETE_CONFIRMATION || isDeleting}>
                {isDeleting ? "Deleting…" : "Delete permanently"}
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
