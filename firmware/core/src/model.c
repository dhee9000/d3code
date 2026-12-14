#include "gadget/model.h"

#include <string.h>

static int phase_rank(uint8_t phase) {
  switch (phase) {
    case GADGET_PHASE_APPROVAL: return 0;
    case GADGET_PHASE_INPUT: return 1;
    case GADGET_PHASE_FAILED: return 2;
    case GADGET_PHASE_DONE: return 3;
    default: return 4;
  }
}

static bool row_before(const gadget_model_t *model, uint8_t left, uint8_t right) {
  const gadget_row_t *a = &model->rows[left];
  const gadget_row_t *b = &model->rows[right];
  int rank_a = phase_rank(a->phase);
  int rank_b = phase_rank(b->phase);
  if (rank_a != rank_b) return rank_a < rank_b;
  if (a->at != b->at) return a->at > b->at;
  return strcmp(a->id, b->id) < 0;
}

static void sort_rows(gadget_model_t *model) {
  for (int i = 1; i < model->count; i++) {
    uint8_t slot = model->order[i];
    int j = i;
    while (j > 0 && row_before(model, slot, model->order[j - 1])) {
      model->order[j] = model->order[j - 1];
      j--;
    }
    model->order[j] = slot;
  }
  model->order_dirty = false;
}

static void reorder(gadget_model_t *model) {
  if (model->hold_order) {
    model->order_dirty = true;
  } else {
    sort_rows(model);
  }
  if (model->selected < 0 && model->count > 0) model->selected = (int8_t)model->order[0];
}

static int position_of(const gadget_model_t *model, int slot) {
  for (int i = 0; i < model->count; i++) {
    if (model->order[i] == slot) return i;
  }
  return -1;
}

static void remove_slot(gadget_model_t *model, int slot) {
  int position = position_of(model, slot);
  if (position < 0) return;
  for (int i = position; i + 1 < model->count; i++) model->order[i] = model->order[i + 1];
  model->count--;
  model->rows[slot].used = false;
  if (model->selected == slot) {
    int next = position < model->count ? position : model->count - 1;
    model->selected = next >= 0 ? (int8_t)model->order[next] : -1;
  }
  model->revision++;
}

void gadget_model_init(gadget_model_t *model) {
  memset(model, 0, sizeof(*model));
  model->selected = -1;
  model->conn = GADGET_CONN_UNPAIRED;
}

void gadget_model_clear(gadget_model_t *model) {
  for (int i = 0; i < GADGET_CFG_ROWS; i++) model->rows[i].used = false;
  model->count = 0;
  model->selected = -1;
  model->sync_until_ms = 0;
  model->order_dirty = false;
  model->summary_state = GADGET_SUMMARY_NONE;
  gadget_model_pending_clear(model);
  model->revision++;
}

void gadget_model_welcome(gadget_model_t *model, uint64_t now_ms) {
  for (int i = 0; i < GADGET_CFG_ROWS; i++) {
    if (model->rows[i].used) model->rows[i].stale = true;
  }
  model->sync_until_ms = now_ms + GADGET_SYNC_WINDOW_MS;
  model->revision++;
}

void gadget_model_settle(gadget_model_t *model, uint64_t now_ms) {
  if (model->sync_until_ms == 0 || now_ms < model->sync_until_ms) return;
  model->sync_until_ms = 0;
  for (int i = 0; i < GADGET_CFG_ROWS; i++) {
    if (model->rows[i].used && model->rows[i].stale) remove_slot(model, i);
  }
}

gadget_row_t *gadget_model_find(gadget_model_t *model, const char *id) {
  for (int i = 0; i < GADGET_CFG_ROWS; i++) {
    if (model->rows[i].used && strcmp(model->rows[i].id, id) == 0) return &model->rows[i];
  }
  return NULL;
}

bool gadget_model_upsert(gadget_model_t *model, const gadget_row_view_t *view, uint64_t now_ms) {
  if (strlen(view->id) >= GADGET_THREAD_ID_SIZE) return false;
  const char *request = view->request != NULL ? view->request : "";
  if (strlen(request) >= GADGET_REQUEST_KEY_SIZE) return false;

  gadget_row_t *row = gadget_model_find(model, view->id);
  bool added = row == NULL;
  if (added) {
    int slot = 0;
    while (slot < GADGET_CFG_ROWS && model->rows[slot].used) slot++;
    if (slot == GADGET_CFG_ROWS) {
      slot = 0;
      while (slot < GADGET_CFG_ROWS && !model->rows[slot].stale) slot++;
      if (slot == GADGET_CFG_ROWS) return false;
      remove_slot(model, slot);
    }
    row = &model->rows[slot];
    memset(row, 0, sizeof(*row));
    row->used = true;
    strcpy(row->id, view->id);
    model->order[model->count++] = (uint8_t)slot;
  }
  bool entered = added || row->phase != view->phase || strcmp(row->request, request) != 0;
  gadget_utf8_copy(row->title, sizeof(row->title), view->title);
  gadget_utf8_copy(row->project, sizeof(row->project), view->project);
  gadget_utf8_copy(row->ask, sizeof(row->ask), view->ask != NULL ? view->ask : "");
  gadget_utf8_copy(row->line, sizeof(row->line), view->line != NULL ? view->line : "");
  strcpy(row->request, request);
  row->phase = (uint8_t)view->phase;
  row->at = view->at;
  row->stale = false;
  if (entered) {
    bool finished = view->phase == GADGET_PHASE_DONE || view->phase == GADGET_PHASE_FAILED;
    /* A thread that had already finished when this session began is not news. */
    bool old_news = added && finished && now_ms < model->sync_until_ms;
    row->since_ms = now_ms;
    row->seen = old_news;
    row->alert = view->phase != GADGET_PHASE_WORKING && !old_news;
  }
  reorder(model);
  model->revision++;
  return true;
}

bool gadget_model_remove(gadget_model_t *model, const char *id) {
  gadget_row_t *row = gadget_model_find(model, id);
  if (row == NULL) return false;
  remove_slot(model, (int)(row - model->rows));
  return true;
}

void gadget_model_hold_order(gadget_model_t *model, bool hold) {
  model->hold_order = hold;
  if (!hold && model->order_dirty) {
    sort_rows(model);
    model->revision++;
  }
}

int gadget_model_count(const gadget_model_t *model) {
  return model->count;
}

gadget_row_t *gadget_model_at(gadget_model_t *model, int position) {
  if (position < 0 || position >= model->count) return NULL;
  return &model->rows[model->order[position]];
}

int gadget_model_selected(const gadget_model_t *model) {
  return model->selected < 0 ? -1 : position_of(model, model->selected);
}

gadget_row_t *gadget_model_selected_row(gadget_model_t *model) {
  return model->selected < 0 ? NULL : &model->rows[model->selected];
}

void gadget_model_select(gadget_model_t *model, int position) {
  if (model->count == 0) return;
  if (position < 0) position = 0;
  if (position >= model->count) position = model->count - 1;
  if (model->selected != (int8_t)model->order[position]) {
    model->selected = (int8_t)model->order[position];
    model->revision++;
  }
}

void gadget_model_mark_seen(gadget_model_t *model, gadget_row_t *row) {
  if (row == NULL || row->seen) return;
  row->seen = true;
  model->revision++;
}

int gadget_model_attention_count(const gadget_model_t *model) {
  int count = 0;
  for (int i = 0; i < GADGET_CFG_ROWS; i++) {
    const gadget_row_t *row = &model->rows[i];
    if (row->used && (row->phase == GADGET_PHASE_APPROVAL || row->phase == GADGET_PHASE_INPUT)) {
      count++;
    }
  }
  return count;
}

bool gadget_model_pending_add(gadget_model_t *model, int32_t id, gadget_command_t command,
                              const char *thread, uint64_t now_ms) {
  for (int i = 0; i < GADGET_CFG_PENDING; i++) {
    gadget_pending_t *pending = &model->pending[i];
    if (pending->used) continue;
    pending->used = true;
    pending->id = id;
    pending->command = (uint8_t)command;
    pending->sent_ms = now_ms;
    gadget_utf8_copy(pending->thread, sizeof(pending->thread), thread);
    model->revision++;
    return true;
  }
  return false;
}

static void take_pending(gadget_model_t *model, gadget_pending_t *pending, gadget_pending_t *out) {
  if (out != NULL) *out = *pending;
  pending->used = false;
  model->revision++;
}

bool gadget_model_pending_take(gadget_model_t *model, int32_t id, gadget_pending_t *out) {
  for (int i = 0; i < GADGET_CFG_PENDING; i++) {
    if (model->pending[i].used && model->pending[i].id == id) {
      take_pending(model, &model->pending[i], out);
      return true;
    }
  }
  return false;
}

bool gadget_model_pending_expire(gadget_model_t *model, uint64_t now_ms, uint32_t timeout_ms,
                                 gadget_pending_t *out) {
  for (int i = 0; i < GADGET_CFG_PENDING; i++) {
    if (model->pending[i].used && now_ms - model->pending[i].sent_ms >= timeout_ms) {
      take_pending(model, &model->pending[i], out);
      return true;
    }
  }
  return false;
}

bool gadget_model_pending_for(const gadget_model_t *model, const char *thread) {
  for (int i = 0; i < GADGET_CFG_PENDING; i++) {
    if (model->pending[i].used && strcmp(model->pending[i].thread, thread) == 0) return true;
  }
  return false;
}

bool gadget_model_pending_clear(gadget_model_t *model) {
  bool any = false;
  for (int i = 0; i < GADGET_CFG_PENDING; i++) {
    any = any || model->pending[i].used;
    model->pending[i].used = false;
  }
  if (any) model->revision++;
  return any;
}

void gadget_model_summary_wait(gadget_model_t *model, const char *thread) {
  model->summary_state = GADGET_SUMMARY_WAITING;
  gadget_utf8_copy(model->summary_thread, sizeof(model->summary_thread), thread);
  model->summary_text[0] = '\0';
  model->revision++;
}

void gadget_model_summary_set(gadget_model_t *model, const char *thread, const char *text) {
  model->summary_state = GADGET_SUMMARY_READY;
  gadget_utf8_copy(model->summary_thread, sizeof(model->summary_thread), thread);
  gadget_utf8_copy(model->summary_text, sizeof(model->summary_text), text);
  model->revision++;
}

void gadget_model_summary_clear(gadget_model_t *model) {
  if (model->summary_state == GADGET_SUMMARY_NONE) return;
  model->summary_state = GADGET_SUMMARY_NONE;
  model->revision++;
}
