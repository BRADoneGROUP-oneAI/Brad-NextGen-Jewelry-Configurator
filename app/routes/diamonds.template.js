import { templateCsv } from "../lib/diamondSheet";
import { appContext } from "../services/context.server";

export const loader = async ({ request }) => {
  await appContext(request);
  return new Response(templateCsv(), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="diamonds-template.csv"',
    },
  });
};
