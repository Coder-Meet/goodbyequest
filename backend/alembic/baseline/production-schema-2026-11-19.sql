--
-- PostgreSQL database dump
--

\restrict HJw1eIjjy65zEpPyCY16tS2L5t1baVPVU42Z4UEm3wGQVb5TfGJsGCg0VDO985e

-- Dumped from database version 16.16 (Debian 16.16-1.pgdg12+1)
-- Dumped by pg_dump version 16.16 (Debian 16.16-1.pgdg12+1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: vector; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;


--
-- Name: EXTENSION vector; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION vector IS 'vector data type and ivfflat and hnsw access methods';


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: academic_organizations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.academic_organizations (
    code character varying(50) NOT NULL,
    name text NOT NULL,
    description text,
    parent_org_code character varying(50),
    last_updated timestamp with time zone DEFAULT now()
);


--
-- Name: app_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.app_users (
    id integer NOT NULL,
    email character varying(255) NOT NULL,
    password_hash character varying(255),
    name character varying(255),
    google_id character varying(255),
    avatar_url text,
    program character varying(200),
    year integer,
    subscription_tier character varying(20) DEFAULT 'free'::character varying,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    clerk_id character varying(255),
    selected_term character varying(10)
);


--
-- Name: app_users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.app_users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: app_users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.app_users_id_seq OWNED BY public.app_users.id;


--
-- Name: availability_notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.availability_notifications (
    id integer NOT NULL,
    watch_id integer NOT NULL,
    section_id integer NOT NULL,
    notification_type character varying(20) NOT NULL,
    message text,
    spots_available integer DEFAULT 0,
    enrollment_total integer DEFAULT 0,
    enrollment_capacity integer DEFAULT 0,
    sent_at timestamp with time zone DEFAULT now(),
    delivery_status character varying(20) DEFAULT 'pending'::character varying,
    delivery_error text
);


--
-- Name: availability_notifications_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.availability_notifications_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: availability_notifications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.availability_notifications_id_seq OWNED BY public.availability_notifications.id;


--
-- Name: availability_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.availability_snapshots (
    id integer NOT NULL,
    section_id integer NOT NULL,
    term_code character varying(10) NOT NULL,
    class_number integer NOT NULL,
    enrollment_capacity integer DEFAULT 0,
    enrollment_total integer DEFAULT 0,
    waitlist_capacity integer DEFAULT 0,
    waitlist_total integer DEFAULT 0,
    is_closed boolean DEFAULT false,
    enrollment_change integer DEFAULT 0,
    spots_available integer DEFAULT 0,
    snapshot_time timestamp with time zone DEFAULT now()
);


--
-- Name: availability_snapshots_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.availability_snapshots_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: availability_snapshots_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.availability_snapshots_id_seq OWNED BY public.availability_snapshots.id;


--
-- Name: availability_watches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.availability_watches (
    id integer NOT NULL,
    user_id character varying(100),
    email character varying(200),
    course_id character varying(20) NOT NULL,
    section_id integer,
    term_code character varying(10) NOT NULL,
    notify_on_open boolean DEFAULT true,
    notify_on_close boolean DEFAULT false,
    min_spots_required integer DEFAULT 1,
    is_active boolean DEFAULT true,
    last_notified timestamp with time zone,
    notification_count integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: availability_watches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.availability_watches_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: availability_watches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.availability_watches_id_seq OWNED BY public.availability_watches.id;


--
-- Name: calendar_term_dates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.calendar_term_dates (
    id integer NOT NULL,
    academic_year character varying(10) NOT NULL,
    term_name character varying(20) NOT NULL,
    event_type character varying(100) NOT NULL,
    date date NOT NULL
);


--
-- Name: calendar_term_dates_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.calendar_term_dates_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: calendar_term_dates_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.calendar_term_dates_id_seq OWNED BY public.calendar_term_dates.id;


--
-- Name: campus_locations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.campus_locations (
    building_code character varying(20) NOT NULL,
    building_name text,
    latitude double precision,
    longitude double precision,
    geojson text,
    last_updated timestamp with time zone DEFAULT now()
);


--
-- Name: chat_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.chat_messages (
    id integer NOT NULL,
    thread_id integer NOT NULL,
    role character varying(20) NOT NULL,
    content text NOT NULL,
    tool_calls_json text,
    created_at timestamp with time zone DEFAULT now(),
    attachments_json text
);


--
-- Name: chat_messages_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.chat_messages_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: chat_messages_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.chat_messages_id_seq OWNED BY public.chat_messages.id;


--
-- Name: chat_threads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.chat_threads (
    id integer NOT NULL,
    user_id integer NOT NULL,
    title character varying(255),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    thread_type character varying(20) DEFAULT 'chat'::character varying,
    is_locked boolean DEFAULT false,
    schedule_id integer
);


--
-- Name: chat_threads_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.chat_threads_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: chat_threads_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.chat_threads_id_seq OWNED BY public.chat_threads.id;


--
-- Name: course_availability; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.course_availability (
    id integer NOT NULL,
    course_id character varying(20),
    term_code character varying(10),
    last_updated timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: course_availability_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.course_availability_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: course_availability_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.course_availability_id_seq OWNED BY public.course_availability.id;


--
-- Name: course_future_offerings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.course_future_offerings (
    id integer NOT NULL,
    subject character varying(10) NOT NULL,
    catalog_number character varying(10) NOT NULL,
    term_code character varying(10) NOT NULL,
    offering_status character varying(10)
);


--
-- Name: course_future_offerings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.course_future_offerings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: course_future_offerings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.course_future_offerings_id_seq OWNED BY public.course_future_offerings.id;


--
-- Name: course_graph; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.course_graph (
    id integer NOT NULL,
    source_course_id character varying(20) NOT NULL,
    target_course_id character varying(20) NOT NULL,
    relationship_type character varying(10) NOT NULL,
    logic_type character varying(5) DEFAULT 'AND'::character varying,
    min_required integer,
    group_id integer
);


--
-- Name: course_graph_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.course_graph_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: course_graph_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.course_graph_id_seq OWNED BY public.course_graph.id;


--
-- Name: course_outline_meetings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.course_outline_meetings (
    id integer NOT NULL,
    outline_id character varying(50) NOT NULL,
    subject character varying(10) NOT NULL,
    catalog_number character varying(10) NOT NULL,
    term_code character varying(10),
    component character varying(10),
    section character varying(10),
    meeting_days text,
    start_time character varying(10),
    end_time character varying(10),
    start_date character varying(20),
    end_date character varying(20),
    location character varying(100),
    instructor_name text,
    instructor_email character varying(200)
);


--
-- Name: course_outline_meetings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.course_outline_meetings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: course_outline_meetings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.course_outline_meetings_id_seq OWNED BY public.course_outline_meetings.id;


--
-- Name: course_outline_text_sections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.course_outline_text_sections (
    id integer NOT NULL,
    outline_id character varying(50) NOT NULL,
    subject character varying(10) NOT NULL,
    catalog_number character varying(10) NOT NULL,
    term_code character varying(10),
    section_type character varying(50) NOT NULL,
    text text,
    html text,
    content_embedding public.vector(768)
);


--
-- Name: course_outline_text_sections_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.course_outline_text_sections_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: course_outline_text_sections_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.course_outline_text_sections_id_seq OWNED BY public.course_outline_text_sections.id;


--
-- Name: course_outlines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.course_outlines (
    id bigint,
    course_id text,
    term text,
    season text,
    sections text,
    types text,
    instructors text,
    title text,
    outline_url text,
    html_content text,
    description text,
    learning_outcomes text,
    assessment text,
    schedule text,
    textbooks text,
    fetched_at text,
    assessment_structured text,
    content_embedding text,
    description_embedding text
);


--
-- Name: course_professors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.course_professors (
    id integer NOT NULL,
    course_id character varying(20) NOT NULL,
    professor_id integer NOT NULL
);


--
-- Name: course_professors_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.course_professors_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: course_professors_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.course_professors_id_seq OWNED BY public.course_professors.id;


--
-- Name: course_ratings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.course_ratings (
    id integer NOT NULL,
    course_id character varying(20) NOT NULL,
    uwflow_id integer,
    description text,
    prereqs text,
    coreqs text,
    antireqs text,
    rating_liked double precision,
    rating_easy double precision,
    rating_useful double precision,
    filled_count integer DEFAULT 0,
    comment_count integer DEFAULT 0,
    last_updated timestamp with time zone DEFAULT now(),
    uwflow_url text,
    leads_to text
);


--
-- Name: course_ratings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.course_ratings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: course_ratings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.course_ratings_id_seq OWNED BY public.course_ratings.id;


--
-- Name: courses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.courses (
    course_id text NOT NULL,
    subject_code text,
    catalog_number text,
    title text,
    description text,
    credits double precision,
    last_updated timestamp with time zone DEFAULT now(),
    prereqs_text text,
    prereqs_courses text,
    antireqs_text text,
    antireqs_courses text,
    coreqs_text text,
    cross_listed text,
    calendar_pid text,
    calendar_updated timestamp with time zone,
    prereqs_html text,
    prereqs_json text,
    antireqs_html text,
    antireqs_json text,
    coreqs_html text,
    description_embedding public.vector(768),
    breadth_category character varying(20),
    search_vector tsvector
);


--
-- Name: doc_tree_nodes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.doc_tree_nodes (
    id integer NOT NULL,
    tree_id integer NOT NULL,
    node_id character varying(20) NOT NULL,
    parent_node_id character varying(20),
    title text NOT NULL,
    level integer DEFAULT 0,
    summary text,
    content text,
    path text,
    summary_embedding public.vector(768)
);


--
-- Name: doc_tree_nodes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.doc_tree_nodes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: doc_tree_nodes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.doc_tree_nodes_id_seq OWNED BY public.doc_tree_nodes.id;


--
-- Name: doc_trees; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.doc_trees (
    id integer NOT NULL,
    doc_type character varying(20) NOT NULL,
    doc_id character varying(100) NOT NULL,
    root_json text NOT NULL,
    node_count integer DEFAULT 0,
    max_depth integer DEFAULT 0,
    source_id integer,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: doc_trees_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.doc_trees_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: doc_trees_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.doc_trees_id_seq OWNED BY public.doc_trees.id;


--
-- Name: exam_schedules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.exam_schedules (
    id integer NOT NULL,
    term_code character varying(10),
    course_id character varying(20),
    section_code character varying(20),
    day character varying(20),
    date date,
    start_time time without time zone,
    end_time time without time zone,
    location character varying(100),
    notes text,
    last_updated timestamp with time zone DEFAULT now()
);


--
-- Name: exam_schedules_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.exam_schedules_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: exam_schedules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.exam_schedules_id_seq OWNED BY public.exam_schedules.id;


--
-- Name: important_dates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.important_dates (
    id integer NOT NULL,
    term_code character varying(10),
    category character varying(50),
    title text NOT NULL,
    description text,
    start_date date,
    end_date date,
    last_updated timestamp with time zone DEFAULT now()
);


--
-- Name: important_dates_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.important_dates_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: important_dates_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.important_dates_id_seq OWNED BY public.important_dates.id;


--
-- Name: professors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.professors (
    id integer NOT NULL,
    code character varying(100) NOT NULL,
    name character varying(200) NOT NULL,
    picture_url text,
    rating_liked double precision,
    rating_clear double precision,
    rating_engaging double precision,
    filled_count integer DEFAULT 0,
    comment_count integer DEFAULT 0,
    rmp_id integer,
    rmp_rating double precision,
    rmp_difficulty double precision,
    rmp_would_take_again double precision,
    rmp_num_ratings integer,
    rmp_department character varying(200),
    rmp_tags text,
    rmp_last_updated timestamp with time zone,
    last_updated timestamp with time zone DEFAULT now(),
    uwflow_url text
);


--
-- Name: program_specialization_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.program_specialization_links (
    id integer NOT NULL,
    program_id character varying(100) NOT NULL,
    specialization_program_id character varying(100) NOT NULL,
    specialization_label text
);


--
-- Name: program_specialization_links_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.program_specialization_links_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: program_specialization_links_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.program_specialization_links_id_seq OWNED BY public.program_specialization_links.id;


--
-- Name: program_text_sections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.program_text_sections (
    id integer NOT NULL,
    program_id character varying(100) NOT NULL,
    section_type character varying(50) NOT NULL,
    html text,
    text text
);


--
-- Name: program_text_sections_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.program_text_sections_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: program_text_sections_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.program_text_sections_id_seq OWNED BY public.program_text_sections.id;


--
-- Name: programs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.programs (
    program_id text NOT NULL,
    code text,
    title text,
    credential_type text,
    field_of_study text,
    faculty text,
    is_coop text,
    required_courses text,
    required_courses_json text,
    elective_courses text,
    specializations text,
    admission_summary text,
    graduation_summary text,
    coop_summary text,
    course_requirements_html text,
    admission_html text,
    graduation_html text,
    coop_html text,
    specializations_html text,
    additional_notes_html text,
    raw_json text,
    calendar_updated text,
    last_updated text,
    requirements_structured text,
    description_embedding text,
    date_start date,
    catalog_activation_date date,
    pid character varying(100)
);


--
-- Name: quest_sections_raw; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.quest_sections_raw (
    id bigint NOT NULL,
    term_code character varying(10) NOT NULL,
    subject_code character varying(10) NOT NULL,
    course_id character varying(20),
    linked_section_id integer,
    course_id_text character varying(40),
    catalog_number character varying(20),
    course_title text,
    class_number integer,
    section_code character varying(40),
    section_component character varying(20),
    section_label_full text,
    campus character varying(100),
    day_time text,
    room text,
    instructor text,
    meeting_dates text,
    status character varying(30),
    status_icon_alt character varying(100),
    is_open boolean,
    is_closed boolean,
    course_index integer,
    row_index integer,
    course_notes text,
    source_file text NOT NULL,
    raw_row_html text,
    parsed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: quest_sections_raw_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.quest_sections_raw_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: quest_sections_raw_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.quest_sections_raw_id_seq OWNED BY public.quest_sections_raw.id;


--
-- Name: quest_subject_scrape_audit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.quest_subject_scrape_audit (
    id integer NOT NULL,
    term_code character varying(10) NOT NULL,
    subject_code character varying(10) NOT NULL,
    source_file text,
    xml_size_bytes bigint DEFAULT 0,
    course_count integer DEFAULT 0,
    section_count integer DEFAULT 0,
    has_data boolean DEFAULT false,
    parse_status character varying(30) DEFAULT 'unknown'::character varying NOT NULL,
    parse_error text,
    parsed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: quest_subject_scrape_audit_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.quest_subject_scrape_audit_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: quest_subject_scrape_audit_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.quest_subject_scrape_audit_id_seq OWNED BY public.quest_subject_scrape_audit.id;


--
-- Name: regulation_sections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.regulation_sections (
    id integer NOT NULL,
    regulation_id character varying(100) NOT NULL,
    section_index integer NOT NULL,
    heading text,
    content text NOT NULL,
    content_embedding public.vector(768)
);


--
-- Name: regulation_sections_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.regulation_sections_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: regulation_sections_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.regulation_sections_id_seq OWNED BY public.regulation_sections.id;


--
-- Name: regulations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.regulations (
    id character varying(100) NOT NULL,
    pid character varying(50) NOT NULL,
    title text NOT NULL,
    grouping_name text,
    date_start date,
    catalog_activation_date date,
    body_html text,
    body_text text,
    scraped_at timestamp with time zone DEFAULT now(),
    content_embedding public.vector(768)
);


--
-- Name: requirement_courses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.requirement_courses (
    id integer NOT NULL,
    group_id integer NOT NULL,
    subject character varying(10) NOT NULL,
    catalog_number character varying(10) NOT NULL,
    title text,
    units double precision DEFAULT 0.50,
    calendar_course_id character varying(50)
);


--
-- Name: requirement_courses_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.requirement_courses_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: requirement_courses_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.requirement_courses_id_seq OWNED BY public.requirement_courses.id;


--
-- Name: requirement_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.requirement_groups (
    id integer NOT NULL,
    program_id character varying(100) NOT NULL,
    label text,
    selection_type character varying(20) NOT NULL,
    selection_n integer,
    order_index integer DEFAULT 0
);


--
-- Name: requirement_groups_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.requirement_groups_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: requirement_groups_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.requirement_groups_id_seq OWNED BY public.requirement_groups.id;


--
-- Name: reviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reviews (
    id bigint NOT NULL,
    course_id text,
    source text,
    prof_name text,
    comment_text text,
    rating text,
    difficulty text,
    created_at text,
    professor_id text,
    course_comment text,
    course_easy text,
    course_useful text,
    liked text,
    prof_comment text,
    prof_clear text,
    prof_engaging text,
    updated_at text,
    comment_embedding public.vector(768),
    uwflow_course_id integer
);


--
-- Name: scraping_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.scraping_tasks (
    id integer NOT NULL,
    source_type character varying(50) NOT NULL,
    target_identifier character varying(100) NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying,
    retry_count integer DEFAULT 0,
    last_error text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: scraping_tasks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.scraping_tasks_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: scraping_tasks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.scraping_tasks_id_seq OWNED BY public.scraping_tasks.id;


--
-- Name: sections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sections (
    id integer NOT NULL,
    course_id character varying(20) NOT NULL,
    term_code character varying(10) NOT NULL,
    class_number integer NOT NULL,
    section_code character varying(20),
    campus character varying(50),
    associated_class integer,
    related_component_1 character varying(10),
    related_component_2 character varying(10),
    enrollment_capacity integer DEFAULT 0,
    enrollment_total integer DEFAULT 0,
    waitlist_capacity integer DEFAULT 0,
    waitlist_total integer DEFAULT 0,
    time_days character varying(20),
    time_start time without time zone,
    time_end time without time zone,
    date_start date,
    date_end date,
    instructor text,
    room character varying(100),
    is_closed boolean DEFAULT false,
    last_updated timestamp with time zone DEFAULT now()
);


--
-- Name: sections_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sections_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sections_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sections_id_seq OWNED BY public.sections.id;


--
-- Name: sequence_legend_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sequence_legend_entries (
    id integer NOT NULL,
    program_id character varying(100) NOT NULL,
    key character varying(50) NOT NULL,
    description text NOT NULL
);


--
-- Name: sequence_legend_entries_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sequence_legend_entries_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sequence_legend_entries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sequence_legend_entries_id_seq OWNED BY public.sequence_legend_entries.id;


--
-- Name: study_work_sequences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.study_work_sequences (
    id integer NOT NULL,
    program_id character varying(100) NOT NULL,
    sequence_number integer NOT NULL,
    position_index integer NOT NULL,
    season character varying(1) NOT NULL,
    code character varying(10) NOT NULL,
    is_academic_term boolean DEFAULT false,
    is_work_term boolean DEFAULT false
);


--
-- Name: study_work_sequences_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.study_work_sequences_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: study_work_sequences_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.study_work_sequences_id_seq OWNED BY public.study_work_sequences.id;


--
-- Name: subjects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subjects (
    code character varying(10) NOT NULL,
    name text,
    last_scraped timestamp with time zone,
    breadth_category character varying(20)
);


--
-- Name: supported_terms; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.supported_terms (
    term_code character varying(10) NOT NULL,
    label character varying(50) NOT NULL,
    is_default boolean DEFAULT false,
    is_active boolean DEFAULT true,
    sort_order integer DEFAULT 0
);


--
-- Name: terms; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.terms (
    term_code character varying(10) NOT NULL,
    name text NOT NULL,
    start_date date,
    end_date date,
    is_active boolean DEFAULT false,
    last_updated timestamp with time zone DEFAULT now()
);


--
-- Name: user_ai_usage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_ai_usage (
    id integer NOT NULL,
    user_id integer NOT NULL,
    usage_type character varying(20) DEFAULT 'chat'::character varying NOT NULL,
    model character varying(100),
    input_tokens integer DEFAULT 0,
    output_tokens integer DEFAULT 0,
    cost_usd double precision DEFAULT 0,
    thread_id integer,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: user_ai_usage_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_ai_usage_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_ai_usage_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_ai_usage_id_seq OWNED BY public.user_ai_usage.id;


--
-- Name: user_schedule_courses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_schedule_courses (
    id integer NOT NULL,
    schedule_id integer NOT NULL,
    section_id integer NOT NULL,
    course_id character varying(20),
    section_code character varying(50),
    professor text,
    day_pattern character varying(20),
    start_time character varying(10),
    end_time character varying(10),
    location character varying(50),
    seats_current integer DEFAULT 0,
    seats_capacity integer DEFAULT 0
);


--
-- Name: user_schedule_courses_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_schedule_courses_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_schedule_courses_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_schedule_courses_id_seq OWNED BY public.user_schedule_courses.id;


--
-- Name: user_schedules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_schedules (
    id integer NOT NULL,
    user_id integer NOT NULL,
    name character varying(200) DEFAULT 'My Schedule'::character varying,
    term character varying(20),
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: user_schedules_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_schedules_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_schedules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_schedules_id_seq OWNED BY public.user_schedules.id;


--
-- Name: user_watchlist; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_watchlist (
    id integer NOT NULL,
    user_id integer NOT NULL,
    section_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    course_id character varying(20),
    notify_enabled boolean DEFAULT false,
    last_notified_at timestamp with time zone,
    term_code character varying(10)
);


--
-- Name: user_watchlist_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_watchlist_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_watchlist_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_watchlist_id_seq OWNED BY public.user_watchlist.id;


--
-- Name: app_users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_users ALTER COLUMN id SET DEFAULT nextval('public.app_users_id_seq'::regclass);


--
-- Name: availability_notifications id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_notifications ALTER COLUMN id SET DEFAULT nextval('public.availability_notifications_id_seq'::regclass);


--
-- Name: availability_snapshots id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_snapshots ALTER COLUMN id SET DEFAULT nextval('public.availability_snapshots_id_seq'::regclass);


--
-- Name: availability_watches id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_watches ALTER COLUMN id SET DEFAULT nextval('public.availability_watches_id_seq'::regclass);


--
-- Name: calendar_term_dates id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_term_dates ALTER COLUMN id SET DEFAULT nextval('public.calendar_term_dates_id_seq'::regclass);


--
-- Name: chat_messages id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.chat_messages ALTER COLUMN id SET DEFAULT nextval('public.chat_messages_id_seq'::regclass);


--
-- Name: chat_threads id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.chat_threads ALTER COLUMN id SET DEFAULT nextval('public.chat_threads_id_seq'::regclass);


--
-- Name: course_availability id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_availability ALTER COLUMN id SET DEFAULT nextval('public.course_availability_id_seq'::regclass);


--
-- Name: course_future_offerings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_future_offerings ALTER COLUMN id SET DEFAULT nextval('public.course_future_offerings_id_seq'::regclass);


--
-- Name: course_graph id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_graph ALTER COLUMN id SET DEFAULT nextval('public.course_graph_id_seq'::regclass);


--
-- Name: course_outline_meetings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_outline_meetings ALTER COLUMN id SET DEFAULT nextval('public.course_outline_meetings_id_seq'::regclass);


--
-- Name: course_outline_text_sections id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_outline_text_sections ALTER COLUMN id SET DEFAULT nextval('public.course_outline_text_sections_id_seq'::regclass);


--
-- Name: course_professors id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_professors ALTER COLUMN id SET DEFAULT nextval('public.course_professors_id_seq'::regclass);


--
-- Name: course_ratings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_ratings ALTER COLUMN id SET DEFAULT nextval('public.course_ratings_id_seq'::regclass);


--
-- Name: doc_tree_nodes id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_tree_nodes ALTER COLUMN id SET DEFAULT nextval('public.doc_tree_nodes_id_seq'::regclass);


--
-- Name: doc_trees id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_trees ALTER COLUMN id SET DEFAULT nextval('public.doc_trees_id_seq'::regclass);


--
-- Name: exam_schedules id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exam_schedules ALTER COLUMN id SET DEFAULT nextval('public.exam_schedules_id_seq'::regclass);


--
-- Name: important_dates id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.important_dates ALTER COLUMN id SET DEFAULT nextval('public.important_dates_id_seq'::regclass);


--
-- Name: program_specialization_links id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.program_specialization_links ALTER COLUMN id SET DEFAULT nextval('public.program_specialization_links_id_seq'::regclass);


--
-- Name: program_text_sections id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.program_text_sections ALTER COLUMN id SET DEFAULT nextval('public.program_text_sections_id_seq'::regclass);


--
-- Name: quest_sections_raw id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quest_sections_raw ALTER COLUMN id SET DEFAULT nextval('public.quest_sections_raw_id_seq'::regclass);


--
-- Name: quest_subject_scrape_audit id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quest_subject_scrape_audit ALTER COLUMN id SET DEFAULT nextval('public.quest_subject_scrape_audit_id_seq'::regclass);


--
-- Name: regulation_sections id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.regulation_sections ALTER COLUMN id SET DEFAULT nextval('public.regulation_sections_id_seq'::regclass);


--
-- Name: requirement_courses id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.requirement_courses ALTER COLUMN id SET DEFAULT nextval('public.requirement_courses_id_seq'::regclass);


--
-- Name: requirement_groups id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.requirement_groups ALTER COLUMN id SET DEFAULT nextval('public.requirement_groups_id_seq'::regclass);


--
-- Name: scraping_tasks id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scraping_tasks ALTER COLUMN id SET DEFAULT nextval('public.scraping_tasks_id_seq'::regclass);


--
-- Name: sections id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sections ALTER COLUMN id SET DEFAULT nextval('public.sections_id_seq'::regclass);


--
-- Name: sequence_legend_entries id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sequence_legend_entries ALTER COLUMN id SET DEFAULT nextval('public.sequence_legend_entries_id_seq'::regclass);


--
-- Name: study_work_sequences id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.study_work_sequences ALTER COLUMN id SET DEFAULT nextval('public.study_work_sequences_id_seq'::regclass);


--
-- Name: user_ai_usage id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_ai_usage ALTER COLUMN id SET DEFAULT nextval('public.user_ai_usage_id_seq'::regclass);


--
-- Name: user_schedule_courses id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_schedule_courses ALTER COLUMN id SET DEFAULT nextval('public.user_schedule_courses_id_seq'::regclass);


--
-- Name: user_schedules id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_schedules ALTER COLUMN id SET DEFAULT nextval('public.user_schedules_id_seq'::regclass);


--
-- Name: user_watchlist id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_watchlist ALTER COLUMN id SET DEFAULT nextval('public.user_watchlist_id_seq'::regclass);


--
-- Name: academic_organizations academic_organizations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.academic_organizations
    ADD CONSTRAINT academic_organizations_pkey PRIMARY KEY (code);


--
-- Name: app_users app_users_clerk_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_users
    ADD CONSTRAINT app_users_clerk_id_key UNIQUE (clerk_id);


--
-- Name: app_users app_users_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_users
    ADD CONSTRAINT app_users_email_key UNIQUE (email);


--
-- Name: app_users app_users_google_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_users
    ADD CONSTRAINT app_users_google_id_key UNIQUE (google_id);


--
-- Name: app_users app_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_users
    ADD CONSTRAINT app_users_pkey PRIMARY KEY (id);


--
-- Name: availability_notifications availability_notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_notifications
    ADD CONSTRAINT availability_notifications_pkey PRIMARY KEY (id);


--
-- Name: availability_snapshots availability_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_snapshots
    ADD CONSTRAINT availability_snapshots_pkey PRIMARY KEY (id);


--
-- Name: availability_watches availability_watches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_watches
    ADD CONSTRAINT availability_watches_pkey PRIMARY KEY (id);


--
-- Name: calendar_term_dates calendar_term_dates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_term_dates
    ADD CONSTRAINT calendar_term_dates_pkey PRIMARY KEY (id);


--
-- Name: campus_locations campus_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.campus_locations
    ADD CONSTRAINT campus_locations_pkey PRIMARY KEY (building_code);


--
-- Name: chat_messages chat_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.chat_messages
    ADD CONSTRAINT chat_messages_pkey PRIMARY KEY (id);


--
-- Name: chat_threads chat_threads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.chat_threads
    ADD CONSTRAINT chat_threads_pkey PRIMARY KEY (id);


--
-- Name: course_availability course_availability_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_availability
    ADD CONSTRAINT course_availability_pkey PRIMARY KEY (id);


--
-- Name: course_future_offerings course_future_offerings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_future_offerings
    ADD CONSTRAINT course_future_offerings_pkey PRIMARY KEY (id);


--
-- Name: course_graph course_graph_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_graph
    ADD CONSTRAINT course_graph_pkey PRIMARY KEY (id);


--
-- Name: course_graph course_graph_source_course_id_target_course_id_relationship_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_graph
    ADD CONSTRAINT course_graph_source_course_id_target_course_id_relationship_key UNIQUE (source_course_id, target_course_id, relationship_type);


--
-- Name: course_outline_meetings course_outline_meetings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_outline_meetings
    ADD CONSTRAINT course_outline_meetings_pkey PRIMARY KEY (id);


--
-- Name: course_outline_text_sections course_outline_text_sections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_outline_text_sections
    ADD CONSTRAINT course_outline_text_sections_pkey PRIMARY KEY (id);


--
-- Name: course_professors course_professors_course_id_professor_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_professors
    ADD CONSTRAINT course_professors_course_id_professor_id_key UNIQUE (course_id, professor_id);


--
-- Name: course_professors course_professors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_professors
    ADD CONSTRAINT course_professors_pkey PRIMARY KEY (id);


--
-- Name: course_ratings course_ratings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_ratings
    ADD CONSTRAINT course_ratings_pkey PRIMARY KEY (id);


--
-- Name: courses courses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.courses
    ADD CONSTRAINT courses_pkey PRIMARY KEY (course_id);


--
-- Name: doc_tree_nodes doc_tree_nodes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_tree_nodes
    ADD CONSTRAINT doc_tree_nodes_pkey PRIMARY KEY (id);


--
-- Name: doc_trees doc_trees_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_trees
    ADD CONSTRAINT doc_trees_pkey PRIMARY KEY (id);


--
-- Name: exam_schedules exam_schedules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exam_schedules
    ADD CONSTRAINT exam_schedules_pkey PRIMARY KEY (id);


--
-- Name: exam_schedules exam_schedules_term_code_course_id_section_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exam_schedules
    ADD CONSTRAINT exam_schedules_term_code_course_id_section_code_key UNIQUE (term_code, course_id, section_code);


--
-- Name: important_dates important_dates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.important_dates
    ADD CONSTRAINT important_dates_pkey PRIMARY KEY (id);


--
-- Name: professors professors_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.professors
    ADD CONSTRAINT professors_code_key UNIQUE (code);


--
-- Name: professors professors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.professors
    ADD CONSTRAINT professors_pkey PRIMARY KEY (id);


--
-- Name: program_specialization_links program_specialization_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.program_specialization_links
    ADD CONSTRAINT program_specialization_links_pkey PRIMARY KEY (id);


--
-- Name: program_text_sections program_text_sections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.program_text_sections
    ADD CONSTRAINT program_text_sections_pkey PRIMARY KEY (id);


--
-- Name: programs programs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.programs
    ADD CONSTRAINT programs_pkey PRIMARY KEY (program_id);


--
-- Name: quest_sections_raw quest_sections_raw_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quest_sections_raw
    ADD CONSTRAINT quest_sections_raw_pkey PRIMARY KEY (id);


--
-- Name: quest_sections_raw quest_sections_raw_term_code_subject_code_class_number_sect_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quest_sections_raw
    ADD CONSTRAINT quest_sections_raw_term_code_subject_code_class_number_sect_key UNIQUE (term_code, subject_code, class_number, section_code, row_index);


--
-- Name: quest_subject_scrape_audit quest_subject_scrape_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quest_subject_scrape_audit
    ADD CONSTRAINT quest_subject_scrape_audit_pkey PRIMARY KEY (id);


--
-- Name: quest_subject_scrape_audit quest_subject_scrape_audit_term_code_subject_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quest_subject_scrape_audit
    ADD CONSTRAINT quest_subject_scrape_audit_term_code_subject_code_key UNIQUE (term_code, subject_code);


--
-- Name: regulation_sections regulation_sections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.regulation_sections
    ADD CONSTRAINT regulation_sections_pkey PRIMARY KEY (id);


--
-- Name: regulations regulations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.regulations
    ADD CONSTRAINT regulations_pkey PRIMARY KEY (id);


--
-- Name: requirement_courses requirement_courses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.requirement_courses
    ADD CONSTRAINT requirement_courses_pkey PRIMARY KEY (id);


--
-- Name: requirement_groups requirement_groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.requirement_groups
    ADD CONSTRAINT requirement_groups_pkey PRIMARY KEY (id);


--
-- Name: reviews reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_pkey PRIMARY KEY (id);


--
-- Name: scraping_tasks scraping_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scraping_tasks
    ADD CONSTRAINT scraping_tasks_pkey PRIMARY KEY (id);


--
-- Name: sections sections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sections
    ADD CONSTRAINT sections_pkey PRIMARY KEY (id);


--
-- Name: sections sections_term_code_class_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sections
    ADD CONSTRAINT sections_term_code_class_number_key UNIQUE (term_code, class_number);


--
-- Name: sequence_legend_entries sequence_legend_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sequence_legend_entries
    ADD CONSTRAINT sequence_legend_entries_pkey PRIMARY KEY (id);


--
-- Name: sequence_legend_entries sequence_legend_entries_program_id_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sequence_legend_entries
    ADD CONSTRAINT sequence_legend_entries_program_id_key_key UNIQUE (program_id, key);


--
-- Name: study_work_sequences study_work_sequences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.study_work_sequences
    ADD CONSTRAINT study_work_sequences_pkey PRIMARY KEY (id);


--
-- Name: subjects subjects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subjects
    ADD CONSTRAINT subjects_pkey PRIMARY KEY (code);


--
-- Name: supported_terms supported_terms_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supported_terms
    ADD CONSTRAINT supported_terms_pkey PRIMARY KEY (term_code);


--
-- Name: terms terms_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.terms
    ADD CONSTRAINT terms_pkey PRIMARY KEY (term_code);


--
-- Name: course_ratings uq_course_rating_course; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_ratings
    ADD CONSTRAINT uq_course_rating_course UNIQUE (course_id);


--
-- Name: course_availability uq_course_term_availability; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_availability
    ADD CONSTRAINT uq_course_term_availability UNIQUE (course_id, term_code);


--
-- Name: course_future_offerings uq_future_offering; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_future_offerings
    ADD CONSTRAINT uq_future_offering UNIQUE (subject, catalog_number, term_code);


--
-- Name: scraping_tasks uq_task_source_target; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scraping_tasks
    ADD CONSTRAINT uq_task_source_target UNIQUE (source_type, target_identifier);


--
-- Name: user_ai_usage user_ai_usage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_ai_usage
    ADD CONSTRAINT user_ai_usage_pkey PRIMARY KEY (id);


--
-- Name: user_schedule_courses user_schedule_courses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_schedule_courses
    ADD CONSTRAINT user_schedule_courses_pkey PRIMARY KEY (id);


--
-- Name: user_schedule_courses user_schedule_courses_schedule_id_section_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_schedule_courses
    ADD CONSTRAINT user_schedule_courses_schedule_id_section_id_key UNIQUE (schedule_id, section_id);


--
-- Name: user_schedules user_schedules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_schedules
    ADD CONSTRAINT user_schedules_pkey PRIMARY KEY (id);


--
-- Name: user_watchlist user_watchlist_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_watchlist
    ADD CONSTRAINT user_watchlist_pkey PRIMARY KEY (id);


--
-- Name: idx_ai_usage_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_usage_created ON public.user_ai_usage USING btree (created_at);


--
-- Name: idx_ai_usage_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_usage_user ON public.user_ai_usage USING btree (user_id);


--
-- Name: idx_app_users_clerk_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_app_users_clerk_id ON public.app_users USING btree (clerk_id);


--
-- Name: idx_app_users_email; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_app_users_email ON public.app_users USING btree (email);


--
-- Name: idx_app_users_google_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_app_users_google_id ON public.app_users USING btree (google_id);


--
-- Name: idx_availability_term; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_availability_term ON public.course_availability USING btree (term_code);


--
-- Name: idx_cg_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cg_source ON public.course_graph USING btree (source_course_id);


--
-- Name: idx_cg_target; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cg_target ON public.course_graph USING btree (target_course_id);


--
-- Name: idx_chat_messages_thread; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_chat_messages_thread ON public.chat_messages USING btree (thread_id);


--
-- Name: idx_chat_threads_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_chat_threads_type ON public.chat_threads USING btree (user_id, thread_type);


--
-- Name: idx_chat_threads_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_chat_threads_user ON public.chat_threads USING btree (user_id);


--
-- Name: idx_course_ratings_liked; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_course_ratings_liked ON public.course_ratings USING btree (rating_liked);


--
-- Name: idx_courses_embedding_hnsw; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_courses_embedding_hnsw ON public.courses USING hnsw (description_embedding public.vector_cosine_ops) WITH (m='16', ef_construction='64');


--
-- Name: idx_courses_search_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_courses_search_gin ON public.courses USING gin (search_vector);


--
-- Name: idx_ctd_term; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ctd_term ON public.calendar_term_dates USING btree (academic_year, term_name);


--
-- Name: idx_dates_term; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dates_term ON public.important_dates USING btree (term_code);


--
-- Name: idx_dt_type_doc; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dt_type_doc ON public.doc_trees USING btree (doc_type, doc_id);


--
-- Name: idx_dtn_node; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dtn_node ON public.doc_tree_nodes USING btree (tree_id, node_id);


--
-- Name: idx_dtn_tree; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dtn_tree ON public.doc_tree_nodes USING btree (tree_id);


--
-- Name: idx_exams_course; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_exams_course ON public.exam_schedules USING btree (course_id);


--
-- Name: idx_future_subj_cat; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_future_subj_cat ON public.course_future_offerings USING btree (subject, catalog_number);


--
-- Name: idx_notifications_sent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_sent ON public.availability_notifications USING btree (sent_at);


--
-- Name: idx_notifications_watch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_watch ON public.availability_notifications USING btree (watch_id);


--
-- Name: idx_om_outline; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_om_outline ON public.course_outline_meetings USING btree (outline_id);


--
-- Name: idx_om_subject_cat; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_om_subject_cat ON public.course_outline_meetings USING btree (subject, catalog_number);


--
-- Name: idx_ots_outline; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ots_outline ON public.course_outline_text_sections USING btree (outline_id);


--
-- Name: idx_ots_subject_cat; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ots_subject_cat ON public.course_outline_text_sections USING btree (subject, catalog_number);


--
-- Name: idx_ots_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ots_type ON public.course_outline_text_sections USING btree (section_type);


--
-- Name: idx_programs_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_programs_code ON public.programs USING btree (code);


--
-- Name: idx_programs_pid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_programs_pid ON public.programs USING btree (program_id);


--
-- Name: idx_pts_program; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pts_program ON public.program_text_sections USING btree (program_id);


--
-- Name: idx_pts_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pts_type ON public.program_text_sections USING btree (section_type);


--
-- Name: idx_qsr_class_num; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_qsr_class_num ON public.quest_sections_raw USING btree (term_code, class_number);


--
-- Name: idx_qsr_course_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_qsr_course_id ON public.quest_sections_raw USING btree (course_id);


--
-- Name: idx_qsr_linked_section_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_qsr_linked_section_id ON public.quest_sections_raw USING btree (linked_section_id);


--
-- Name: idx_qsr_term_subject; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_qsr_term_subject ON public.quest_sections_raw USING btree (term_code, subject_code);


--
-- Name: idx_qssa_subject; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_qssa_subject ON public.quest_subject_scrape_audit USING btree (subject_code);


--
-- Name: idx_qssa_term; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_qssa_term ON public.quest_subject_scrape_audit USING btree (term_code);


--
-- Name: idx_reg_group; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_reg_group ON public.regulations USING btree (grouping_name);


--
-- Name: idx_reg_pid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_reg_pid ON public.regulations USING btree (pid);


--
-- Name: idx_reg_sec_reg; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_reg_sec_reg ON public.regulation_sections USING btree (regulation_id);


--
-- Name: idx_req_course_group; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_req_course_group ON public.requirement_courses USING btree (group_id);


--
-- Name: idx_req_group_program; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_req_group_program ON public.requirement_groups USING btree (program_id);


--
-- Name: idx_reviews_embedding_hnsw; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_reviews_embedding_hnsw ON public.reviews USING hnsw (comment_embedding public.vector_cosine_ops) WITH (m='16', ef_construction='64');


--
-- Name: idx_sections_course; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sections_course ON public.sections USING btree (course_id);


--
-- Name: idx_sections_course_class; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sections_course_class ON public.sections USING btree (course_id, class_number);


--
-- Name: idx_snapshots_class_term; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_snapshots_class_term ON public.availability_snapshots USING btree (term_code, class_number);


--
-- Name: idx_snapshots_section; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_snapshots_section ON public.availability_snapshots USING btree (section_id);


--
-- Name: idx_snapshots_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_snapshots_time ON public.availability_snapshots USING btree (snapshot_time);


--
-- Name: idx_sws_program; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sws_program ON public.study_work_sequences USING btree (program_id);


--
-- Name: idx_tasks_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tasks_status ON public.scraping_tasks USING btree (status);


--
-- Name: idx_tree_nodes_embedding_hnsw; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tree_nodes_embedding_hnsw ON public.doc_tree_nodes USING hnsw (summary_embedding public.vector_cosine_ops) WITH (m='16', ef_construction='64');


--
-- Name: idx_user_sched_courses_sched; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_sched_courses_sched ON public.user_schedule_courses USING btree (schedule_id);


--
-- Name: idx_user_schedules_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_schedules_user ON public.user_schedules USING btree (user_id);


--
-- Name: idx_user_watchlist_term_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_watchlist_term_code ON public.user_watchlist USING btree (term_code);


--
-- Name: idx_user_watchlist_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_watchlist_user ON public.user_watchlist USING btree (user_id);


--
-- Name: idx_watches_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_watches_active ON public.availability_watches USING btree (is_active);


--
-- Name: idx_watches_course; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_watches_course ON public.availability_watches USING btree (course_id);


--
-- Name: idx_watches_section; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_watches_section ON public.availability_watches USING btree (section_id);


--
-- Name: uq_user_watchlist_term; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_user_watchlist_term ON public.user_watchlist USING btree (user_id, section_id, course_id, term_code);


--
-- Name: availability_notifications availability_notifications_section_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_notifications
    ADD CONSTRAINT availability_notifications_section_id_fkey FOREIGN KEY (section_id) REFERENCES public.sections(id);


--
-- Name: availability_notifications availability_notifications_watch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_notifications
    ADD CONSTRAINT availability_notifications_watch_id_fkey FOREIGN KEY (watch_id) REFERENCES public.availability_watches(id);


--
-- Name: availability_snapshots availability_snapshots_section_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_snapshots
    ADD CONSTRAINT availability_snapshots_section_id_fkey FOREIGN KEY (section_id) REFERENCES public.sections(id);


--
-- Name: availability_watches availability_watches_course_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_watches
    ADD CONSTRAINT availability_watches_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(course_id);


--
-- Name: availability_watches availability_watches_section_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_watches
    ADD CONSTRAINT availability_watches_section_id_fkey FOREIGN KEY (section_id) REFERENCES public.sections(id);


--
-- Name: chat_messages chat_messages_thread_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.chat_messages
    ADD CONSTRAINT chat_messages_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES public.chat_threads(id) ON DELETE CASCADE;


--
-- Name: chat_threads chat_threads_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.chat_threads
    ADD CONSTRAINT chat_threads_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.app_users(id) ON DELETE CASCADE;


--
-- Name: course_availability course_availability_course_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_availability
    ADD CONSTRAINT course_availability_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(course_id) ON DELETE CASCADE;


--
-- Name: course_ratings course_ratings_course_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_ratings
    ADD CONSTRAINT course_ratings_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(course_id);


--
-- Name: doc_tree_nodes doc_tree_nodes_tree_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_tree_nodes
    ADD CONSTRAINT doc_tree_nodes_tree_id_fkey FOREIGN KEY (tree_id) REFERENCES public.doc_trees(id) ON DELETE CASCADE;


--
-- Name: exam_schedules exam_schedules_course_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.exam_schedules
    ADD CONSTRAINT exam_schedules_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(course_id);


--
-- Name: program_specialization_links program_specialization_links_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.program_specialization_links
    ADD CONSTRAINT program_specialization_links_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.programs(program_id) ON DELETE CASCADE;


--
-- Name: program_text_sections program_text_sections_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.program_text_sections
    ADD CONSTRAINT program_text_sections_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.programs(program_id) ON DELETE CASCADE;


--
-- Name: quest_sections_raw quest_sections_raw_linked_section_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quest_sections_raw
    ADD CONSTRAINT quest_sections_raw_linked_section_id_fkey FOREIGN KEY (linked_section_id) REFERENCES public.sections(id);


--
-- Name: quest_sections_raw quest_sections_raw_subject_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quest_sections_raw
    ADD CONSTRAINT quest_sections_raw_subject_code_fkey FOREIGN KEY (subject_code) REFERENCES public.subjects(code);


--
-- Name: quest_subject_scrape_audit quest_subject_scrape_audit_subject_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quest_subject_scrape_audit
    ADD CONSTRAINT quest_subject_scrape_audit_subject_code_fkey FOREIGN KEY (subject_code) REFERENCES public.subjects(code);


--
-- Name: regulation_sections regulation_sections_regulation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.regulation_sections
    ADD CONSTRAINT regulation_sections_regulation_id_fkey FOREIGN KEY (regulation_id) REFERENCES public.regulations(id) ON DELETE CASCADE;


--
-- Name: requirement_courses requirement_courses_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.requirement_courses
    ADD CONSTRAINT requirement_courses_group_id_fkey FOREIGN KEY (group_id) REFERENCES public.requirement_groups(id) ON DELETE CASCADE;


--
-- Name: requirement_groups requirement_groups_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.requirement_groups
    ADD CONSTRAINT requirement_groups_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.programs(program_id) ON DELETE CASCADE;


--
-- Name: sequence_legend_entries sequence_legend_entries_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sequence_legend_entries
    ADD CONSTRAINT sequence_legend_entries_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.programs(program_id) ON DELETE CASCADE;


--
-- Name: study_work_sequences study_work_sequences_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.study_work_sequences
    ADD CONSTRAINT study_work_sequences_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.programs(program_id) ON DELETE CASCADE;


--
-- Name: user_ai_usage user_ai_usage_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_ai_usage
    ADD CONSTRAINT user_ai_usage_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.app_users(id) ON DELETE CASCADE;


--
-- Name: user_schedule_courses user_schedule_courses_schedule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_schedule_courses
    ADD CONSTRAINT user_schedule_courses_schedule_id_fkey FOREIGN KEY (schedule_id) REFERENCES public.user_schedules(id) ON DELETE CASCADE;


--
-- Name: user_schedules user_schedules_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_schedules
    ADD CONSTRAINT user_schedules_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.app_users(id) ON DELETE CASCADE;


--
-- Name: user_watchlist user_watchlist_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_watchlist
    ADD CONSTRAINT user_watchlist_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.app_users(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--

\unrestrict HJw1eIjjy65zEpPyCY16tS2L5t1baVPVU42Z4UEm3wGQVb5TfGJsGCg0VDO985e

