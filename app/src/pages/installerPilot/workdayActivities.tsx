export { ActivityIcon } from "../../components/projects/ActivityIcon";
import { ACTIVITY_SPANISH as SPANISH } from "../../../../supabase/functions/_shared/activityNames";
export const activityLabel = (name: string, es: boolean) => es ? SPANISH[name] ?? name : name;
