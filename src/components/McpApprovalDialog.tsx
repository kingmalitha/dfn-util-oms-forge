import { Bot, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { decideApproval, useMcpState } from "@/lib/mcp/store";

/** Approval prompt for a build Claude requested through MCP. Closing it counts as Deny. */
export function McpApprovalDialog() {
  const { approval } = useMcpState();
  return (
    <Dialog open={approval !== null} onOpenChange={(o) => !o && decideApproval("deny")}>
      <DialogContent className="max-w-md" showClose={false}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bot className="size-4" /> Claude requests a build
          </DialogTitle>
          <DialogDescription>
            {approval ? (
              <>
                <span className="text-foreground font-semibold">{approval.mode}</span> build of{" "}
                <span className="text-foreground font-semibold">{approval.tiers}</span>
                {approval.modules && <span className="font-mono"> ({approval.modules})</span>}
                {" - "}
                {approval.reason}
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => decideApproval("deny")}>
            <X /> Deny
          </Button>
          <Button variant="outline" onClick={() => decideApproval("approve30")}>
            Allow for 30 min
          </Button>
          <Button onClick={() => decideApproval("approve")}>
            <Check /> Approve
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
