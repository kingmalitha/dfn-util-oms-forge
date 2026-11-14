import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

function App() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-80">
        <CardHeader>
          <CardTitle>OMS Builder</CardTitle>
        </CardHeader>
        <CardContent className="text-muted-foreground text-sm">
          Core, Country and Custom Maven chain builder.
        </CardContent>
      </Card>
    </main>
  );
}

export default App;
