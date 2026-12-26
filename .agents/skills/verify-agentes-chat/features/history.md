# Routine history
## Sub-features
Check the model on each run and the agent default.
## How to get to it (user POV)
Sign in, open Routines and select the scheduled check.
## Driving it with T3
Run the routine with a model override. Change the choice, run again and reopen history. Compare the visible models with usage_records.model for kind agent joined on routine_runs.agent_run_id. Check the agent default again. Run the web and phone history tests separately for missing model data.
## Gotchas
A router call can use a different model. Ignore it. A run without agent usage must have no model label.
