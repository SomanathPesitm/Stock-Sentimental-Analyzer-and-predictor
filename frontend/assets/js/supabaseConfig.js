import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm";

const SUPABASE_URL = "https://fikklkvilunztkkjhcdu.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZpa2tsa3ZpbHVuenRra2poY2R1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjIzNDk0ODksImV4cCI6MjA3NzkyNTQ4OX0.UKz-ECARNs_LugjgFAJ2cdk-Z412pcq30re_p2JSLi8";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
