-- MY STREET — run this in the Supabase SQL editor AFTER applying
-- supabase/migrations/20261201000000_my_street_backend.sql.
-- Every row must show table_exists = true, rls_enabled = true and policies > 0.

with expected (name) as (
  values
    ('profiles'), ('communities'), ('memberships'), ('community_follows'),
    ('posts'), ('comments'), ('comment_reactions'), ('reactions'), ('saves'),
    ('reports'), ('user_blocks'), ('user_roles'),
    ('conversations'), ('conversation_members'), ('messages'),
    ('message_reactions'), ('message_reports'),
    ('businesses'), ('business_products'), ('inventory_movements'),
    ('business_contacts'), ('business_follows'), ('product_price_history'),
    ('sales'), ('sale_items'), ('invoices'), ('invoice_items'), ('share_links'),
    ('verification_requests'), ('moderation_actions'), ('notifications'),
    ('community_places'), ('community_notices'), ('community_polls'),
    ('poll_options'), ('poll_votes'), ('opportunity_posts'),
    ('residency_checks'), ('residency_pings')
)
select
  e.name                                   as table_name,
  to_regclass('public.' || e.name) is not null as table_exists,
  coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.' || e.name)), false) as rls_enabled,
  (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = e.name) as policies
from expected e
order by e.name;

-- Storage buckets the app uploads to.
select b.id as bucket, b.public
from storage.buckets b
where b.id in ('avatars', 'post-media', 'chat-media', 'place-photos', 'business-media', 'verification')
order by b.id;

-- Backend functions the app calls.
with expected (name) as (
  values
    ('claim_username'), ('username_available'), ('is_member'), ('is_mod'),
    ('has_role'), ('is_business_owner'), ('is_conversation_member'),
    ('is_conversation_admin'), ('can_send_message'),
    ('create_community_conversation'), ('join_community_conversation'),
    ('create_direct_conversation'), ('add_group_member'),
    ('decide_group_membership'), ('set_group_role'), ('moderate_message'),
    ('search_neighbours'), ('find_by_username'), ('nearby_neighbours'),
    ('public_profile'), ('public_catalogue'), ('shared_document'),
    ('complete_sale'), ('adjust_stock'), ('next_invoice_number'),
    ('review_verification'), ('report_content'), ('report_map_issue'),
    ('sync_phone_verification'), ('create_poll'), ('start_residency_check'),
    ('record_residency_ping'), ('confirm_residency'),
    ('cancel_residency_check'), ('request_residency_review'),
    ('distance_metres')
)
select e.name as function_name, count(p.oid) as overloads
from expected e
join pg_proc p on p.proname = e.name
join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
group by e.name
order by e.name;
